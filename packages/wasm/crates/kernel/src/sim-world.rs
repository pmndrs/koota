//! Table access shared by the Rust example systems and the ECS comparison.
use crate::query::Query;
use crate::table::Table;
use crate::world::{World, ADD};

/// The world the simulation runs in.
pub(crate) static mut WORLD: *mut World = core::ptr::null_mut();

#[inline(always)]
pub(crate) fn w() -> *mut World {
    unsafe { WORLD }
}

/// A dense walk binds its columns once per table. Tracking batches look up
/// the current row of each matching handle.
#[derive(Clone, Copy)]
pub(crate) struct Rows {
    pub(crate) table: usize,
    pub(crate) stride: usize,
    pub(crate) count: usize,
    pub(crate) entities: *const u32,
}

impl Rows {
    unsafe fn new(table: *const Table) -> Self {
        Self {
            table: (*table).id,
            stride: (*table).stride(),
            count: (*table).entities.len(),
            entities: (*table).entities.ptr,
        }
    }

    #[inline(always)]
    pub(crate) unsafe fn column(self, t: u32) -> *mut f64 {
        (*w()).header.stores[t as usize].get(self.table) as *mut f64
    }
}

pub(crate) unsafe fn tables(query: *const Query) -> impl Iterator<Item = Rows> {
    (0..(*query).tables.len())
        .map(move |i| Rows::new((*query).tables.get(i) as *const Table))
        .filter(|table| table.count != 0)
}

pub(crate) unsafe fn locate(id: usize) -> (Rows, usize) {
    let loc = *(*w()).location(id);
    (Rows::new(loc.table), loc.row)
}

pub(crate) unsafe fn query(all: &[u32], none: &[u32], added: &[u32]) -> *mut Query {
    let groups = if added.is_empty() {
        alloc::vec![]
    } else {
        alloc::vec![(ADD, added.to_vec())]
    };
    let index = (*w()).create_query(all, none, &[], &groups) as usize;
    &mut *(&mut (*w()).queries)[index] as *mut Query
}
