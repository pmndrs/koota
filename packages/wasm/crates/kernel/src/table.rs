//! A table holds one row per entity with the same set of table traits. Its header stays
//! at a fixed address. The entity list and the columns grow together.

use crate::list::List;
use crate::world::{World, ID_MASK, MAX_TRAITS};
use alloc::boxed::Box;
use alloc::vec::Vec;

pub type Shape = [u32; MAX_TRAITS / 32];

struct Column {
    trait_id: usize,
    fields: usize,
    data: Vec<f64>,
}

#[repr(C)]
pub struct Table {
    pub entities: List,
    pub id: usize,
    pub revision: u32,
    pub shape: Shape,
    columns: Vec<Column>,
    edges: Vec<*mut Table>,
}

#[derive(Clone, Copy)]
#[repr(C)]
pub struct Location {
    pub table: *mut Table,
    pub row: usize,
}

impl Table {
    pub fn stride(&self) -> usize {
        self.entities.cap as usize
    }

    fn push(&mut self, entity: u32, stores: &mut [List]) -> usize {
        let row = self.entities.len();
        let old = self.stride();
        self.entities.push(entity);
        let stride = self.stride();
        if stride != old {
            for column in &mut self.columns {
                column.data.resize(stride * column.fields, 0.0);
                for field in (1..column.fields).rev() {
                    column
                        .data
                        .copy_within(field * old..(field + 1) * old, field * stride);
                }
                let store = &mut stores[column.trait_id];
                store.extend_to(self.id + 1);
                store.set(self.id, column.data.as_mut_ptr() as u32);
            }
        }
        self.revision = self.revision.wrapping_add(1);
        row
    }
}

impl Drop for Table {
    fn drop(&mut self) {
        unsafe { self.entities.free() }
    }
}

impl World {
    /// Cache a transition in both directions. Repeated toggles need no shape lookup.
    pub fn step(&mut self, id: usize, t: usize) -> *mut Table {
        unsafe {
            let from = (*self.location(id)).table;
            let source = &*from;
            if let Some(&to) = source.edges.get(t) {
                if !to.is_null() {
                    return to;
                }
            }
            let mut shape = source.shape;
            shape[t >> 5] ^= 1 << (t & 31);
            let to = self.table_for(shape);
            for (a, b) in [(from, to), (to, from)] {
                let edges = &mut (*a).edges;
                if edges.len() <= t {
                    edges.resize(t + 1, core::ptr::null_mut());
                }
                edges[t] = b;
            }
            to
        }
    }

    pub fn table_for(&mut self, shape: Shape) -> *mut Table {
        if let Some(&index) = self.by_shape.get(&shape) {
            return &mut *self.tables[index];
        }
        let id = self.tables.len();
        let mut columns = Vec::new();
        for (word, &held) in shape.iter().enumerate() {
            let mut bits = held;
            while bits != 0 {
                let trait_id = word * 32 + bits.trailing_zeros() as usize;
                let fields = self.traits[trait_id].fields;
                if fields != 0 {
                    columns.push(Column {
                        trait_id,
                        fields,
                        data: Vec::new(),
                    });
                }
                bits &= bits - 1;
            }
        }
        let mut table = Box::new(Table {
            entities: List::new(),
            id,
            revision: 0,
            shape,
            columns,
            edges: Vec::new(),
        });
        let ptr = &mut *table as *mut Table;
        for query in &mut self.queries {
            query.bind(&table);
        }
        self.by_shape.insert(shape, id);
        self.tables.push(table);
        ptr
    }

    #[inline(always)]
    pub fn location(&self, id: usize) -> *mut Location {
        unsafe { (self.header.locations.get(id >> 10) as *mut Location).add(id & 1023) }
    }

    /// Copies the surviving fields directly to the final table, then packs the old one.
    pub fn place(&mut self, entity: u32, target: *mut Table) {
        let id = (entity & ID_MASK) as usize;
        unsafe {
            let location = self.location(id);
            let source = (*location).table;
            if source == target {
                return;
            }
            let row = (*target).push(entity, &mut self.header.stores);
            if !source.is_null() {
                let from = (*location).row;
                let stride = (*target).stride();
                for column in &mut (*target).columns {
                    let t = column.trait_id;
                    if (*source).shape[t >> 5] & (1 << (t & 31)) == 0 {
                        continue;
                    }
                    let data = self.header.stores[t].get((*source).id) as *const f64;
                    for field in 0..column.fields {
                        column.data[field * stride + row] =
                            *data.add(field * (*source).stride() + from);
                    }
                }
                self.detach(id);
            }
            *location = Location { table: target, row };
            self.header.rows_revision = self.header.rows_revision.wrapping_add(1);
        }
    }

    pub fn detach(&mut self, id: usize) {
        unsafe {
            let location = self.location(id);
            let table = &mut *(*location).table;
            let row = (*location).row;
            let moved = table.entities.pop();
            let last = table.entities.len();
            if last != row {
                table.entities.set(row, moved);
                (*self.location((moved & ID_MASK) as usize)).row = row;
                let stride = table.stride();
                for column in &mut table.columns {
                    for field in column.data.chunks_exact_mut(stride) {
                        field[row] = field[last];
                    }
                }
            }
            (*location).table = core::ptr::null_mut();
            table.revision = table.revision.wrapping_add(1);
            self.header.rows_revision = self.header.rows_revision.wrapping_add(1);
        }
    }
}
