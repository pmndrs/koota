//! Plain queries bind whole tables. Only sparse filters and tracking readers need
//! individual entity lists. A reader remembers when it last reported each entity.

use crate::list::List;
use crate::table::{Shape, Table};
use crate::world::{World, ADD, CHANGE, ENTER, EXCLUDED, EXIT, ID_MASK, PAGE};
use alloc::boxed::Box;
use alloc::vec::Vec;

#[derive(Clone, Copy, Default)]
pub struct Stamp {
    added: u64,
    changed: u64,
}

#[repr(C)]
pub struct Query {
    pub tables: List,
    pub shown: List,
    pub filtered: u32,
    pub index: u32,
    pub subscribers: [u32; 2],
    before: bool,
    all: Vec<u32>,
    none: Vec<u32>,
    any: Vec<u32>,
    sparse: Shape,
    tracked: Vec<(usize, u32)>,
    born: u64,
    seen: Vec<Vec<u64>>,
    // One bit per block of 16 entity ids. Changes to a filter can complete a pending match.
    dirty: Vec<u64>,
}

impl Drop for Query {
    fn drop(&mut self) {
        unsafe {
            self.tables.free();
            self.shown.free();
        }
    }
}

impl Query {
    pub fn bind(&mut self, table: &Table) {
        let possible = |id: &u32| {
            let word = *id as usize >> 5;
            (table.shape[word] | self.sparse[word]) & (1 << (id & 31)) != 0
        };
        if self.all.iter().all(possible)
            && !self
                .none
                .iter()
                .any(|id| table.shape[*id as usize >> 5] & (1 << (id & 31)) != 0)
            && (self.any.is_empty() || self.any.iter().any(possible))
        {
            self.tables.push(table as *const Table as u32);
        }
    }

    pub fn cover(&mut self, page: usize) {
        if self.tracked.is_empty() {
            return;
        }
        if page >= self.seen.len() {
            self.seen.resize_with(page + 1, Vec::new);
            self.dirty.resize(page + 1, 0);
        }
        self.seen[page] = alloc::vec![0; PAGE];
    }

    fn matches(&self, world: &World, id: usize) -> bool {
        let holds = |t: &u32| world.held(id, *t as usize);
        self.all.iter().all(holds)
            && !self.none.iter().any(holds)
            && (self.any.is_empty() || self.any.iter().any(holds))
    }

    fn ready(&self, world: &World, id: usize) -> bool {
        if self.tracked.is_empty() {
            return true;
        }
        let seen = self.seen[id >> 10][id & 1023];
        let since = if seen == 0 { self.born } else { seen };
        self.tracked.iter().all(|&(t, kind)| {
            let stamp = world.traits[t].stamps[id >> 10][id & 1023];
            let time = if kind == ADD {
                stamp.added
            } else {
                stamp.changed
            };
            time > since
        })
    }

    fn collect(&self, world: &World, shown: &mut List) {
        shown.clear();
        let tracked = !self.tracked.is_empty();
        let changed = self
            .dirty
            .iter()
            .map(|word| word.count_ones() as usize)
            .sum::<usize>();
        if tracked && changed == 0 {
            return;
        }
        let count = (0..self.tables.len())
            .map(|i| unsafe { (*(self.tables.get(i) as *const Table)).entities.len() })
            .sum::<usize>();
        if tracked && changed * 64 < count {
            for page in 0..self.dirty.len() {
                let mut bits = self.dirty[page];
                while bits != 0 {
                    let start = (page << 10) + (bits.trailing_zeros() as usize * 16);
                    bits &= bits - 1;
                    for id in start..start + 16 {
                        let location = unsafe { *world.location(id) };
                        if location.table.is_null()
                            || !self.ready(world, id)
                            || !self.matches(world, id)
                        {
                            continue;
                        }
                        shown.push(unsafe { (*location.table).entities.get(location.row) });
                    }
                }
            }
            // Multi-trait additions are reported in candidate order, including after swaps.
            if self.tracked.len() > 1 && shown.len() > 1 {
                unsafe {
                    core::slice::from_raw_parts_mut(shown.ptr, shown.len()).sort_unstable_by_key(
                        |e| {
                            let loc = *world.location((e & ID_MASK) as usize);
                            ((*loc.table).id, loc.row)
                        },
                    );
                }
            }
        } else {
            for i in 0..self.tables.len() {
                let table = unsafe { &*(self.tables.get(i) as *const Table) };
                for row in 0..table.entities.len() {
                    let entity = table.entities.get(row);
                    let id = (entity & ID_MASK) as usize;
                    if self.ready(world, id) && self.matches(world, id) {
                        shown.push(entity);
                    }
                }
            }
        }
    }
}

impl World {
    pub fn create_query(
        &mut self,
        all: &[u32],
        none: &[u32],
        any: &[u32],
        groups: &[(u32, Vec<u32>)],
    ) -> u32 {
        let index = self.queries.len() as u32;
        let mut query = Box::new(Query {
            tables: List::new(),
            shown: List::new(),
            filtered: 0,
            index,
            subscribers: [0; 2],
            before: false,
            all: all.to_vec(),
            none: none.to_vec(),
            any: any.to_vec(),
            sparse: self.sparse,
            tracked: Vec::new(),
            born: self.clock,
            seen: Vec::new(),
            dirty: Vec::new(),
        });
        if !all.contains(&EXCLUDED) {
            query.none.push(EXCLUDED);
        }
        for (kind, terms) in groups {
            for &t in terms {
                query.all.push(t);
                query.tracked.push((t as usize, *kind));
                let info = &mut self.traits[t as usize];
                if info.stamps.is_empty() {
                    for &page in &self.owned {
                        info.cover(page as usize);
                    }
                    for i in 0..self.header.entities.len() {
                        let id = (self.header.entities.get(i) & ID_MASK) as usize;
                        if self.held(id, t as usize) {
                            self.traits[t as usize].stamps[id >> 10][id & 1023] = Stamp {
                                added: 2,
                                changed: 2,
                            };
                        }
                    }
                }
                if *kind == CHANGE {
                    let observed = &mut self.header.observed[t as usize];
                    *observed = observed.saturating_add(1);
                    self.header.tracking_revision += 1;
                }
            }
        }
        let tracked = !query.tracked.is_empty();
        query.filtered = tracked as u32;
        for &t in query.all.iter().chain(&query.none).chain(&query.any) {
            let info = &mut self.traits[t as usize];
            if info.sparse {
                query.filtered = 1;
            }
            if tracked && !info.readers.contains(&index) {
                info.readers.push(index);
            }
        }
        for table in &self.tables {
            query.bind(table);
        }
        if tracked {
            for &page in &self.owned {
                query.cover(page as usize);
            }
            // Existing matches get one read of their history. Other entities start at birth.
            for i in 0..self.header.entities.len() {
                let id = (self.header.entities.get(i) & ID_MASK) as usize;
                if query.matches(self, id) {
                    query.seen[id >> 10][id & 1023] = 1;
                    query.dirty[id >> 10] |= 1 << ((id & 1023) >> 4);
                }
            }
            self.clock += 1;
        }
        self.queries.push(query);
        index
    }

    pub fn stamp(&mut self, id: usize, t: usize, event: u32) {
        let info = &mut self.traits[t];
        if !info.stamps.is_empty() {
            let stamp = &mut info.stamps[id >> 10][id & 1023];
            if event == ADD {
                stamp.added = self.clock;
            }
            if event == ADD || event == CHANGE {
                stamp.changed = self.clock;
            }
        }
        for &index in &info.readers {
            self.queries[index as usize].dirty[id >> 10] |= 1 << ((id & 1023) >> 4);
        }
    }

    pub fn consume(&mut self, index: usize) {
        let mut shown = core::mem::replace(&mut self.queries[index].shown, List::new());
        self.queries[index].collect(self, &mut shown);
        let query = &mut self.queries[index];
        query.shown = shown;
        if query.tracked.is_empty() {
            return;
        }
        query.dirty.fill(0);
        for i in 0..query.shown.len() {
            let id = (query.shown.get(i) & ID_MASK) as usize;
            query.seen[id >> 10][id & 1023] = self.clock;
        }
        self.clock += 1;
    }

    pub fn watch(&mut self, entity: u32, before: bool, alive: bool) {
        let id = (entity & ID_MASK) as usize;
        for &index in &self.watched {
            let query = &self.queries[index];
            let matches = alive && query.matches(self, id) && query.ready(self, id);
            if before {
                self.queries[index].before = matches;
            } else if query.before != matches && query.subscribers[(!matches) as usize] != 0 {
                self.events.extend_from_slice(&[
                    if matches { ENTER } else { EXIT },
                    entity,
                    index as u32,
                ]);
            }
        }
    }
}
