//! A descriptor names a whole table, with its count, entity handles, optional
//! lookup index and direct column addresses.

use core::marker::PhantomData;

use crate::{Entity, Trait};

/// Words in a row before its column addresses.
const ROW_HEADER: usize = 4;

#[derive(Clone, Copy)]
pub struct Row(*const u32);

impl Row {
    #[inline(always)]
    unsafe fn len(self) -> usize {
        *self.0 as usize
    }

    #[inline(always)]
    unsafe fn entities<'a>(self) -> &'a [Entity] {
        core::slice::from_raw_parts(*self.0.add(1) as *const Entity, self.len())
    }

    #[inline(always)]
    unsafe fn cols(self, base: usize) -> *const *mut u8 {
        self.0.add(ROW_HEADER + base) as *const *mut u8
    }
}

/// One member of a query's data tuple.
///
/// # Safety
/// `COLUMNS` must be the number of column addresses the term consumes in a row.
pub unsafe trait Term {
    /// A copy of the entity's values that the callback borrows.
    type Local;
    type Item<'i>;
    type Columns<'p>;
    const COLUMNS: usize;
    unsafe fn load(row: Row, base: usize, offset: usize) -> Self::Local;
    fn item<'i>(local: &'i mut Self::Local) -> Self::Item<'i>;
    unsafe fn store(local: &Self::Local, row: Row, base: usize, offset: usize);
    unsafe fn columns<'p>(row: Row, base: usize) -> Self::Columns<'p>;
}

unsafe impl<'a, T: Trait> Term for &'a T {
    type Local = T;
    type Item<'i> = &'i T;
    type Columns<'p> = T::Columns<'p>;
    const COLUMNS: usize = T::COLUMNS;

    #[inline(always)]
    unsafe fn load(row: Row, base: usize, offset: usize) -> T {
        T::load(row.cols(base), offset)
    }

    #[inline(always)]
    fn item<'i>(local: &'i mut T) -> &'i T {
        local
    }

    #[inline(always)]
    unsafe fn store(_local: &T, _row: Row, _base: usize, _offset: usize) {}

    #[inline(always)]
    unsafe fn columns<'p>(row: Row, base: usize) -> T::Columns<'p> {
        T::columns(row.cols(base), row.len())
    }
}

unsafe impl<'a, T: Trait> Term for &'a mut T {
    type Local = T;
    type Item<'i> = &'i mut T;
    type Columns<'p> = T::ColumnsMut<'p>;
    const COLUMNS: usize = T::COLUMNS;

    #[inline(always)]
    unsafe fn load(row: Row, base: usize, offset: usize) -> T {
        T::load(row.cols(base), offset)
    }

    #[inline(always)]
    fn item<'i>(local: &'i mut T) -> &'i mut T {
        local
    }

    #[inline(always)]
    unsafe fn store(local: &T, row: Row, base: usize, offset: usize) {
        local.store(row.cols(base), offset)
    }

    #[inline(always)]
    unsafe fn columns<'p>(row: Row, base: usize) -> T::ColumnsMut<'p> {
        T::columns_mut(row.cols(base), row.len())
    }
}

unsafe impl Term for Entity {
    type Local = Entity;
    type Item<'i> = Entity;
    type Columns<'p> = &'p [Entity];
    const COLUMNS: usize = 0;

    #[inline(always)]
    unsafe fn load(row: Row, _base: usize, index: usize) -> Entity {
        *row.entities().get_unchecked(index)
    }

    #[inline(always)]
    fn item<'i>(local: &'i mut Entity) -> Entity {
        *local
    }

    #[inline(always)]
    unsafe fn store(_local: &Entity, _row: Row, _base: usize, _offset: usize) {}

    #[inline(always)]
    unsafe fn columns<'p>(row: Row, _base: usize) -> &'p [Entity] {
        row.entities()
    }
}

/// The data a query reads and writes: one term or a tuple of terms.
///
/// # Safety
/// `COLUMNS` must be the number of column addresses in a row of the query's table.
pub unsafe trait QueryData {
    type Local;
    type Item<'i>;
    type Columns<'p>;
    const COLUMNS: usize;
    unsafe fn load(row: Row, offset: usize) -> Self::Local;
    fn item<'i>(local: &'i mut Self::Local) -> Self::Item<'i>;
    unsafe fn store(local: &Self::Local, row: Row, offset: usize);
    unsafe fn columns<'p>(row: Row) -> Self::Columns<'p>;
}

unsafe impl<A: Term> QueryData for A {
    type Local = A::Local;
    type Item<'i> = A::Item<'i>;
    type Columns<'p> = A::Columns<'p>;
    const COLUMNS: usize = A::COLUMNS;

    #[inline(always)]
    unsafe fn load(row: Row, offset: usize) -> Self::Local {
        A::load(row, 0, offset)
    }

    #[inline(always)]
    fn item<'i>(local: &'i mut Self::Local) -> Self::Item<'i> {
        A::item(local)
    }

    #[inline(always)]
    unsafe fn store(local: &Self::Local, row: Row, offset: usize) {
        A::store(local, row, 0, offset)
    }

    #[inline(always)]
    unsafe fn columns<'p>(row: Row) -> Self::Columns<'p> {
        A::columns(row, 0)
    }
}

macro_rules! tuple_query_data {
    ($($term:ident $local:ident),+) => {
        unsafe impl<$($term: Term),+> QueryData for ($($term,)+) {
            type Local = ($($term::Local,)+);
            type Item<'i> = ($($term::Item<'i>,)+);
            type Columns<'p> = ($($term::Columns<'p>,)+);
            const COLUMNS: usize = 0 $(+ $term::COLUMNS)+;

            #[inline(always)]
            #[allow(unused_assignments)]
            unsafe fn load(row: Row, offset: usize) -> Self::Local {
                let mut base = 0;
                ($({
                    let value = $term::load(row, base, offset);
                    base += $term::COLUMNS;
                    value
                },)+)
            }

            #[inline(always)]
            fn item<'i>(local: &'i mut Self::Local) -> Self::Item<'i> {
                let ($($local,)+) = local;
                ($($term::item($local),)+)
            }

            #[inline(always)]
            #[allow(unused_assignments)]
            unsafe fn store(local: &Self::Local, row: Row, offset: usize) {
                let ($($local,)+) = local;
                let mut base = 0;
                $(
                    $term::store($local, row, base, offset);
                    base += $term::COLUMNS;
                )+
            }

            #[inline(always)]
            #[allow(unused_assignments)]
            unsafe fn columns<'p>(row: Row) -> Self::Columns<'p> {
                let mut base = 0;
                ($({
                    let columns = $term::columns(row, base);
                    base += $term::COLUMNS;
                    columns
                },)+)
            }
        }
    };
}

tuple_query_data!(A a);
tuple_query_data!(A a, B b);
tuple_query_data!(A a, B b, C c);
tuple_query_data!(A a, B b, C c, D d);
tuple_query_data!(A a, B b, C c, D d, E e);
tuple_query_data!(A a, B b, C c, D d, E e, F f);
tuple_query_data!(A a, B b, C c, D d, E e, F f, G g);
tuple_query_data!(A a, B b, C c, D d, E e, F f, G g, H h);

/// Filter that requires a trait without reading it.
pub struct With<T>(PhantomData<T>);

/// Filter that excludes entities holding a trait.
pub struct Not<T>(PhantomData<T>);

/// The entities matching a set of terms and filters, resolved by the host before the call.
pub struct Query<Q: QueryData, F = ()> {
    rows: *const u32,
    tables: usize,
    marker: PhantomData<(Q, F)>,
}

impl<Q: QueryData, F> Query<Q, F> {
    /// # Safety
    /// `rows` must point at `tables` rows laid out for `Q`.
    #[inline(always)]
    pub(crate) unsafe fn new(rows: *const u32, tables: usize) -> Self {
        Query {
            rows,
            tables,
            marker: PhantomData,
        }
    }

    #[inline(always)]
    fn row(&self, table: usize) -> Row {
        Row(unsafe { self.rows.add(table * (ROW_HEADER + Q::COLUMNS)) })
    }

    /// Number of matching entities.
    pub fn len(&self) -> usize {
        (0..self.tables)
            .map(|table| unsafe { self.row(table).len() })
            .sum()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Calls `f` with each entity's values. Written terms are stored back after the call.
    #[inline]
    pub fn each(&mut self, mut f: impl FnMut(Q::Item<'_>)) {
        for table in 0..self.tables {
            let row = self.row(table);
            for index in 0..unsafe { row.len() } {
                unsafe {
                    let mut local = Q::load(row, index);
                    f(Q::item(&mut local));
                    Q::store(&local, row, index);
                }
            }
        }
    }

    /// The matched tables, for kernels that work on whole columns.
    #[inline]
    pub fn tables(&mut self) -> Tables<'_, Q> {
        Tables {
            rows: self.rows,
            tables: self.tables,
            next: 0,
            marker: PhantomData,
        }
    }
}

pub struct Tables<'q, Q: QueryData> {
    rows: *const u32,
    tables: usize,
    next: usize,
    marker: PhantomData<&'q mut Q>,
}

impl<'q, Q: QueryData> Iterator for Tables<'q, Q> {
    type Item = Table<'q, Q>;

    #[inline]
    fn next(&mut self) -> Option<Table<'q, Q>> {
        if self.next == self.tables {
            return None;
        }
        let row = Row(unsafe { self.rows.add(self.next * (ROW_HEADER + Q::COLUMNS)) });
        self.next += 1;
        Some(Table {
            row,
            marker: PhantomData,
        })
    }
}

/// One dense table. Every column slice spans exactly the matching rows.
pub struct Table<'q, Q: QueryData> {
    row: Row,
    marker: PhantomData<&'q mut Q>,
}

impl<'q, Q: QueryData> Table<'q, Q> {
    #[inline]
    pub fn len(&self) -> usize {
        unsafe { self.row.len() }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Column slices for every term, in term order.
    #[inline]
    pub fn columns(&mut self) -> Q::Columns<'_> {
        unsafe { Q::columns(self.row) }
    }
}

/// A query that can also reach one entity by its handle, in constant time.
///
/// The host builds a handle index for it. Use a plain `Query` when a system only walks.
pub struct Lookup<Q: QueryData, F = ()> {
    query: Query<Q, F>,
}

impl<Q: QueryData, F> Lookup<Q, F> {
    #[inline(always)]
    pub(crate) fn new(query: Query<Q, F>) -> Self {
        Lookup { query }
    }

    #[inline]
    fn locate(&self, entity: Entity) -> Option<(Row, usize)> {
        if self.query.tables == 0 {
            return None;
        }
        unsafe {
            let descriptor = self.query.rows;
            let lookup = *descriptor.add(2) as *const u32;
            let mask = *descriptor.add(3);
            let mut slot = entity.0 & mask;
            loop {
                let entry = lookup.add(slot as usize * 3);
                let row = *entry.add(1) as *const u32;
                if row.is_null() {
                    return None;
                }
                if *entry == entity.0 {
                    return Some((Row(row), *entry.add(2) as usize));
                }
                slot = (slot + 1) & mask;
            }
        }
    }

    /// Whether the entity matches the query.
    #[inline]
    pub fn contains(&self, entity: Entity) -> bool {
        self.locate(entity).is_some()
    }

    /// A copy of the entity's values, if it matches the query.
    #[inline]
    pub fn get(&self, entity: Entity) -> Option<Q::Local> {
        let (row, offset) = self.locate(entity)?;
        Some(unsafe { Q::load(row, offset) })
    }

    /// Calls `f` with the entity's values and stores written terms back. Returns whether the
    /// entity matched.
    #[inline]
    pub fn update(&mut self, entity: Entity, f: impl FnOnce(Q::Item<'_>)) -> bool {
        let Some((row, offset)) = self.locate(entity) else {
            return false;
        };
        unsafe {
            let mut local = Q::load(row, offset);
            f(Q::item(&mut local));
            Q::store(&local, row, offset);
        }
        true
    }
}

impl<Q: QueryData, F> core::ops::Deref for Lookup<Q, F> {
    type Target = Query<Q, F>;

    #[inline(always)]
    fn deref(&self) -> &Query<Q, F> {
        &self.query
    }
}

impl<Q: QueryData, F> core::ops::DerefMut for Lookup<Q, F> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut Query<Q, F> {
        &mut self.query
    }
}
