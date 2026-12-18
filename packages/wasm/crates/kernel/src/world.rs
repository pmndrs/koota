//! A world leases ids in blocks. Dense trait data follows table rows while sparse
//! data and reader stamps follow ids. Entry points deliver events outside the borrow.

use crate::query::{Query, Stamp};
use crate::table::{Location, Shape, Table};
use alloc::alloc::{alloc, alloc_zeroed, dealloc, Layout};
use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use crate::list::List;
use crate::space;

#[link(wasm_import_module = "env")]
extern "C" {
    /// Tells the host which world owns a page of ids now, or zero for none.
    fn own(page: u32, world: u32);
}

pub const NONE: u32 = u32::MAX;
pub const ID_MASK: u32 = 0x00ff_ffff;
pub const PAGE: usize = 1024;
pub const MAX_TRAITS: usize = 1024;
pub const MAX_PAGES: usize = 1 << 14;
pub const MAX_WORLDS: usize = 256;

/// Trait events, which are also the kinds of a tracking group and of a command.
pub const ADD: u32 = 0;
pub const REMOVE: u32 = 1;
pub const CHANGE: u32 = 2;
/// A command and an entity event.
pub const DESTROY: u32 = 3;
pub const SPAWN: u32 = 4;
/// An entity joined or left a query.
pub const ENTER: u32 = 5;
pub const EXIT: u32 = 6;

/// The trait every query excludes. The world's own entity holds it.
pub const EXCLUDED: u32 = 0;

/// What worlds share: who owns each page of entity ids, and what an id keeps across owners.
#[repr(C)]
pub struct Space {
    /// The world that owns each page, or zero. A host reads it to find an entity's world.
    pub owners: [u8; MAX_PAGES],
    /// Per page, where each id sits in its world's entity list.
    pub positions: [*mut u32; MAX_PAGES],
    /// Per page, the generation of each id. A page that changes owner continues from it.
    pub generations: [*mut u8; MAX_PAGES],
    pub worlds: [*mut World; MAX_WORLDS],
    pub next: u32,
    pub free: Vec<u32>,
}

impl Space {
    /// Hands a page of ids to a world.
    pub fn lease(&mut self, owner: u32) -> usize {
        let page = match self.free.pop() {
            Some(page) => page as usize,
            None => {
                assert!((self.next as usize) < MAX_PAGES);
                self.next += 1;
                self.next as usize - 1
            }
        };
        self.owners[page] = owner as u8;
        unsafe { own(page as u32, owner) };
        if self.positions[page].is_null() {
            self.positions[page] = page_of::<u32>(1, 0);
            self.generations[page] = page_of::<u8>(1, 0);
        }
        page
    }

    /// Takes a page back. Every handle into it goes stale before another world can lease it.
    pub fn release(&mut self, page: usize) {
        for offset in 0..PAGE {
            unsafe {
                let generation = self.generations[page].add(offset);
                *generation = (*generation).wrapping_add(1);
            }
        }
        self.owners[page] = 0;
        unsafe { own(page as u32, 0) };
        self.free.push(page as u32);
    }
}

/// State a host reads and writes in place, at the start of a world.
#[repr(C)]
pub struct Header {
    /// Open defer scopes. Structural changes join the command log while it is not zero.
    pub defer_depth: u32,
    /// Whether the command log holds anything.
    pub unsettled: u32,
    /// Advances when a change observer comes or goes, so a walk can cache that it has none.
    pub tracking_revision: u32,
    /// The world's number in the space.
    pub index: u32,
    /// Live entities, including the world entity.
    pub entities: List,
    pub alive: u32,
    /// Arguments that are lists: trait ids for a spawn or a query.
    pub scratch: [u32; 256],
    /// Field values for a spawn or an add.
    pub values: [f64; 256],
    /// Change observers per trait. A write only reports itself when its trait has one.
    pub observed: [u8; MAX_TRAITS],
    /// Advances when a trait is added, removed or written.
    pub versions: [u32; MAX_TRAITS],

    /// Addresses of columns by table id, or by id block for a sparse trait.
    pub stores: [List; MAX_TRAITS],
    pub masks: [List; MAX_TRAITS / 32],
    pub locations: List,
    pub rows_revision: u32,
}

pub struct TraitInfo {
    pub fields: usize,
    pub defaults: Vec<f64>,
    pub sparse: bool,
    pub stamps: Vec<Vec<Stamp>>,
    pub readers: Vec<u32>,
    pub subscribers: [u32; 3],
}

impl TraitInfo {
    pub fn cover(&mut self, page: usize) {
        if page >= self.stamps.len() {
            self.stamps.resize_with(page + 1, Vec::new);
        }
        self.stamps[page] = alloc::vec![Stamp::default(); PAGE];
    }
}

/// A page of 1024 entries of `count` values each, all set to `fill`.
fn page_of<T>(count: usize, fill: u8) -> *mut T {
    let layout = page_layout::<T>(count);
    unsafe {
        if fill == 0 {
            return alloc_zeroed(layout) as *mut T;
        }
        let page = alloc(layout);
        core::ptr::write_bytes(page, fill, layout.size());
        page as *mut T
    }
}

fn page_layout<T>(count: usize) -> Layout {
    unsafe { Layout::from_size_align_unchecked(PAGE * count * core::mem::size_of::<T>(), 16) }
}

unsafe fn free_page<T>(page: *mut T, count: usize) {
    if !page.is_null() {
        dealloc(page as *mut u8, page_layout::<T>(count));
    }
}

/// Where an id sits in the entity list of the world that owns its page.
#[inline(always)]
fn position(id: usize) -> *mut u32 {
    unsafe { (*space()).positions.get_unchecked(id >> 10).add(id & 1023) }
}

#[repr(C)]
pub struct World {
    pub header: Header,
    free: Vec<u32>,
    pub owned: Vec<u32>,
    page: u32,
    cursor: u32,
    words: usize,
    pub sparse: Shape,
    pub traits: Vec<TraitInfo>,
    #[allow(
        clippy::vec_box,
        reason = "Rows and queries hold table addresses across growth"
    )]
    pub tables: Vec<Box<Table>>,
    pub by_shape: BTreeMap<Shape, usize>,
    #[allow(
        clippy::vec_box,
        reason = "Host views hold query addresses across growth"
    )]
    pub queries: Vec<Box<Query>>,
    pub watched: Vec<usize>,
    pub clock: u64,
    pub commands: Vec<u32>,
    pub command_values: Vec<f64>,
    pub spawn_traits: Vec<u32>,
    pub events: Vec<u32>,
    pub delivering: bool,
    pub world_entity: u32,
    pub spawn_subscribers: u32,
    pub destroy_subscribers: u32,
}

impl World {
    /// A world in place at `world`, which must be zeroed memory.
    pub unsafe fn start(world: *mut World, index: u32) {
        macro_rules! field {
            ($name:ident, $value:expr) => {
                core::ptr::addr_of_mut!((*world).$name).write($value)
            };
        }
        (*world).header.index = index;
        field!(owned, Vec::new());
        field!(page, NONE);
        field!(traits, Vec::new());
        field!(queries, Vec::new());
        field!(watched, Vec::new());
        field!(commands, Vec::new());
        field!(command_values, Vec::new());
        field!(events, Vec::new());
        field!(world_entity, NONE);

        field!(free, Vec::new());
        field!(tables, Vec::new());
        field!(by_shape, BTreeMap::new());
        field!(spawn_traits, Vec::new());
        field!(clock, 2);
        let world = &mut *world;
        world.register_trait(0, false);
        world.world_entity = world.spawn_with(&[EXCLUDED]);
    }

    pub unsafe fn end(world: *mut World) {
        let this = &mut *world;
        for &page in &this.owned {
            (*space()).release(page as usize);
            free_page(this.header.locations.get(page as usize) as *mut Location, 1);
        }
        this.header.locations.free();
        for pages in &mut this.header.masks[..this.words] {
            for i in 0..pages.len() {
                free_page(pages.get(i) as *mut u32, 1);
            }
            pages.free();
        }
        for (t, info) in this.traits.iter().enumerate() {
            let store = &mut this.header.stores[t];
            if info.sparse {
                for i in 0..store.len() {
                    free_page(store.get(i) as *mut f64, info.fields);
                }
            }
            store.free();
        }
        this.header.entities.free();
        core::ptr::drop_in_place(world);
        dealloc(world as *mut u8, Layout::new::<World>());
    }

    /// Leases another page of ids and covers it everywhere the world indexes by id.
    #[cold]
    fn lease(&mut self) {
        let page = unsafe { (*space()).lease(self.header.index) };
        self.owned.push(page as u32);
        self.page = page as u32;
        self.cursor = 0;
        for word in 0..self.words {
            if self.sparse[word] == 0 {
                continue;
            }
            let pages = &mut self.header.masks[word];
            pages.extend_to(page + 1);
            pages.set(page, page_of::<u32>(1, 0) as u32);
        }

        self.header.locations.extend_to(page + 1);
        self.header
            .locations
            .set(page, page_of::<Location>(1, 0) as u32);
        for info in &mut self.traits {
            if !info.stamps.is_empty() {
                info.cover(page);
            }
        }
        for query in &mut self.queries {
            query.cover(page);
        }
    }

    pub fn register_trait(&mut self, fields: usize, sparse: bool) -> u32 {
        let id = self.traits.len();
        assert!(id < MAX_TRAITS);
        self.words = (id >> 5) + 1;
        if sparse && self.sparse[id >> 5] == 0 {
            let pages = &mut self.header.masks[id >> 5];
            for &page in self.owned.iter() {
                pages.extend_to(page as usize + 1);
                pages.set(page as usize, page_of::<u32>(1, 0) as u32);
            }
        }
        if sparse {
            self.sparse[id >> 5] |= 1 << (id & 31);
        }
        self.traits.push(TraitInfo {
            fields,
            defaults: alloc::vec![0.0; fields],
            sparse,
            readers: Vec::new(),
            stamps: Vec::new(),
            subscribers: [0; 3],
        });
        id as u32
    }

    #[inline(always)]
    pub fn word(&self, word: usize, id: usize) -> *mut u32 {
        unsafe {
            let page = *self.header.masks.get_unchecked(word).ptr.add(id >> 10);
            (page as *mut u32).add(id & 1023)
        }
    }

    /// The entity must belong to a page the world owns, as one found through the page does.
    #[inline(always)]
    pub fn is_alive(&self, entity: u32) -> bool {
        let at = unsafe { *position((entity & ID_MASK) as usize) };
        at < self.header.alive && self.header.entities.get(at as usize) == entity
    }

    #[inline(always)]
    pub fn has(&self, entity: u32, trait_id: u32) -> bool {
        self.is_alive(entity) && self.held((entity & ID_MASK) as usize, trait_id as usize)
    }

    pub fn held(&self, id: usize, t: usize) -> bool {
        let bit = 1 << (t & 31);
        unsafe {
            if self.traits[t].sparse {
                return *self.word(t >> 5, id) & bit != 0;
            }
            (*(*self.location(id)).table).shape[t >> 5] & bit != 0
        }
    }

    fn initialize(&mut self, id: usize, t: usize, values: *const f64) {
        let info = &self.traits[t];
        if info.fields == 0 {
            return;
        }
        let (key, row, stride) = if info.sparse {
            (id >> 10, id & 1023, PAGE)
        } else {
            unsafe {
                let loc = *self.location(id);
                ((*loc.table).id, loc.row, (*loc.table).stride())
            }
        };
        let store = &mut self.header.stores[t];
        if info.sparse && (key >= store.len() || store.get(key) == 0) {
            store.extend_to(key + 1);
            store.set(key, page_of::<f64>(info.fields, 0) as u32);
        }
        let source = if values.is_null() {
            info.defaults.as_ptr()
        } else {
            values
        };
        let address = store.get(key) as *mut f64;
        for field in 0..info.fields {
            unsafe {
                *address.add(field * stride + row) = *source.add(field);
            }
        }
    }

    /// The next id of the current page, with the generation the page has for it.
    #[inline(always)]
    fn fresh(&mut self) -> u32 {
        if self.page == NONE || self.cursor as usize == PAGE {
            self.lease();
        }
        let offset = self.cursor as usize;
        self.cursor += 1;
        let generation = unsafe { *(*space()).generations[self.page as usize].add(offset) };
        (generation as u32) << 24 | (self.page << 10) | offset as u32
    }

    fn reserve(&mut self) -> u32 {
        self.free.pop().unwrap_or_else(|| self.fresh())
    }

    pub fn spawn_with(&mut self, traits: &[u32]) -> u32 {
        self.header.scratch[..traits.len()].copy_from_slice(traits);
        self.spawn(traits.len())
    }

    /// Reserve immediately and publish once, after all the columns have their values.
    pub fn spawn(&mut self, count: usize) -> u32 {
        let entity = self.reserve();
        if self.header.defer_depth == 0 {
            self.publish(entity, count);
        } else {
            let start = self.spawn_traits.len() as u32;
            let mut fields = 0;
            for &listed in &self.header.scratch[..count] {
                if listed >> 31 != 0 {
                    fields += self.traits[(listed & 0x7fff_ffff) as usize].fields;
                }
            }
            self.spawn_traits
                .extend_from_slice(&[count as u32, fields as u32]);
            self.spawn_traits
                .extend_from_slice(&self.header.scratch[..count]);
            self.commands.extend_from_slice(&[
                SPAWN,
                entity,
                start,
                self.command_values.len() as u32,
            ]);
            self.command_values
                .extend_from_slice(&self.header.values[..fields]);
            self.header.unsettled = 1;
        }
        entity
    }

    fn publish(&mut self, entity: u32, count: usize) {
        let id = (entity & ID_MASK) as usize;
        self.watch(entity, true, false);
        let mut shape = [0; MAX_TRAITS / 32];
        for &listed in &self.header.scratch[..count] {
            let t = (listed & 0x7fff_ffff) as usize;
            if !self.traits[t].sparse {
                shape[t >> 5] |= 1 << (t & 31);
            }
        }
        let table = self.table_for(shape);
        self.place(entity, table);
        unsafe {
            *position(id) = self.header.alive;
        }
        self.header.entities.push(entity);
        self.header.alive += 1;
        let mut cursor = 0;
        for i in 0..count {
            let listed = self.header.scratch[i];
            let t = (listed & 0x7fff_ffff) as usize;
            let values = if listed >> 31 != 0 {
                let start = cursor;
                cursor += self.traits[t].fields;
                self.header.values[start..cursor].as_ptr()
            } else {
                core::ptr::null()
            };
            if self.traits[t].sparse {
                unsafe {
                    *self.word(t >> 5, id) |= 1 << (t & 31);
                }
            }
            self.initialize(id, t, values);
            self.notify(entity, t, ADD);
        }
        self.watch(entity, false, true);
        if self.spawn_subscribers != 0 {
            self.events.extend_from_slice(&[SPAWN, entity, 0]);
        }
    }

    fn notify(&mut self, entity: u32, t: usize, kind: u32) {
        self.header.versions[t] = self.header.versions[t].wrapping_add(1);
        self.stamp((entity & ID_MASK) as usize, t, kind);
        if self.traits[t].subscribers[kind as usize] != 0 {
            self.events.extend_from_slice(&[kind, entity, t as u32]);
        }
    }

    fn toggle(&mut self, entity: u32, t: usize, event: u32, values: *const f64) {
        let id = (entity & ID_MASK) as usize;
        if !self.is_alive(entity) || self.held(id, t) == (event == ADD) {
            return;
        }
        self.watch(entity, true, true);
        let bit = 1 << (t & 31);
        if !self.traits[t].sparse {
            let table = self.step(id, t);
            self.place(entity, table);
        } else {
            unsafe {
                *self.word(t >> 5, id) ^= bit;
            }
            self.header.rows_revision = self.header.rows_revision.wrapping_add(1);
        }
        if event == ADD {
            self.initialize(id, t, values);
        }
        self.notify(entity, t, event);
        self.watch(entity, false, true);
    }

    pub fn apply_add(&mut self, entity: u32, t: usize, values: *const f64) {
        self.toggle(entity, t, ADD, values);
    }

    pub fn apply_remove(&mut self, entity: u32, t: usize) {
        self.toggle(entity, t, REMOVE, core::ptr::null());
    }

    pub fn apply_destroy(&mut self, entity: u32) {
        if !self.is_alive(entity) {
            return;
        }
        let id = (entity & ID_MASK) as usize;
        self.watch(entity, true, true);
        if self.destroy_subscribers != 0 && entity != self.world_entity {
            self.events.extend_from_slice(&[DESTROY, entity, 0]);
        }
        let table = unsafe { (*self.location(id)).table };
        for word in 0..self.words {
            let mut bits = unsafe { (*table).shape[word] };
            if self.sparse[word] != 0 {
                let held = self.word(word, id);
                unsafe {
                    bits |= *held;
                    *held = 0;
                }
            }
            while bits != 0 {
                let t = word * 32 + bits.trailing_zeros() as usize;
                bits &= bits - 1;
                self.header.versions[t] = self.header.versions[t].wrapping_add(1);
                if self.traits[t].subscribers[REMOVE as usize] != 0 {
                    self.events.extend_from_slice(&[REMOVE, entity, t as u32]);
                }
            }
        }
        self.watch(entity, false, false);
        self.detach(id);
        self.header.alive -= 1;
        let last = self.header.entities.pop();
        unsafe {
            let at = *position(id);
            if at != self.header.alive {
                self.header.entities.set(at as usize, last);
                *position((last & ID_MASK) as usize) = at;
            }
            *position(id) = NONE;
            let generation = (*space()).generations[id >> 10].add(id & 1023);
            *generation = (*generation).wrapping_add(1);
            self.free.push((*generation as u32) << 24 | id as u32);
        }
    }

    pub fn apply_change(&mut self, entity: u32, t: usize) {
        if !self.has(entity, t as u32) {
            return;
        }
        self.watch(entity, true, true);
        self.notify(entity, t, CHANGE);
        self.watch(entity, false, true);
    }

    /// Appends a structural change to the command log, with a copy of its values.
    pub fn defer(&mut self, kind: u32, entity: u32, trait_id: u32, values: *const f64) {
        let mut start = NONE;
        if !values.is_null() {
            start = self.command_values.len() as u32;
            let fields = self.traits[trait_id as usize].fields;
            self.command_values
                .extend_from_slice(unsafe { core::slice::from_raw_parts(values, fields) });
        }
        self.commands
            .extend_from_slice(&[kind, entity, trait_id, start]);
        self.header.unsettled = 1;
    }

    /// Applies the command that starts at `head`. A command for a dead entity does nothing.
    pub fn apply_command(&mut self, head: usize) {
        let kind = self.commands[head];
        let entity = self.commands[head + 1];
        let trait_id = self.commands[head + 2] as usize;
        let start = self.commands[head + 3];
        match kind {
            SPAWN => {
                let count = self.spawn_traits[trait_id] as usize;
                let fields = self.spawn_traits[trait_id + 1] as usize;
                self.header.scratch[..count]
                    .copy_from_slice(&self.spawn_traits[trait_id + 2..trait_id + 2 + count]);
                self.header.values[..fields]
                    .copy_from_slice(&self.command_values[start as usize..start as usize + fields]);
                self.publish(entity, count);
            }
            ADD => {
                let values = if start == NONE {
                    core::ptr::null()
                } else {
                    unsafe { self.command_values.as_ptr().add(start as usize) }
                };
                self.apply_add(entity, trait_id, values);
            }
            REMOVE => {
                self.apply_remove(entity, trait_id);
            }
            _ => {
                self.apply_destroy(entity);
            }
        }
    }

    /// Adds or removes a subscriber: to a trait event by trait, to a query by query, or to
    /// spawns and destroys.
    pub fn subscribe(&mut self, kind: u32, target: usize, delta: i32) {
        let count = match kind {
            ADD | REMOVE | CHANGE => &mut self.traits[target].subscribers[kind as usize],
            SPAWN => &mut self.spawn_subscribers,
            DESTROY => &mut self.destroy_subscribers,
            _ => &mut self.queries[target].subscribers[(kind - ENTER) as usize],
        };
        *count = count.wrapping_add_signed(delta);
        if kind >= ENTER {
            if self.queries[target].subscribers == [0, 0] {
                self.watched.retain(|&q| q != target);
            } else if !self.watched.contains(&target) {
                self.watched.push(target);
            }
        }
        if kind == CHANGE {
            let observed = &mut self.header.observed[target];
            *observed = observed.wrapping_add_signed(delta as i8);
            self.header.tracking_revision += 1;
        }
    }
}
