//! A lean Koota core in Rust. Worlds live in one module and share its space of entity ids. A
//! host such as TS drives them through plain exports, and Rust systems in the same module call
//! the engine directly.

#![no_std]

extern crate alloc;

#[cfg(feature = "ecs-bench")]
#[path = "../../../../../benches/investigations/ecs/kernel.rs"]
mod ecs_bench;
mod heap;
mod list;
mod ops;
mod query;
#[path = "sim-world.rs"]
mod sim_world;
#[cfg(not(feature = "ecs-bench"))]
mod sims;
mod table;
mod world;

use alloc::alloc::{alloc_zeroed, Layout};
use alloc::vec::Vec;
use core::mem::MaybeUninit;
use core::ptr::addr_of_mut;

use query::Query;
use world::{Space, World, ID_MASK, MAX_WORLDS};

#[global_allocator]
static HEAP: heap::Heap = heap::Heap;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

static mut SPACE: MaybeUninit<Space> = MaybeUninit::zeroed();

/// What worlds share. `k_reset` must have run.
#[inline(always)]
pub(crate) fn space() -> *mut Space {
    addr_of_mut!(SPACE) as *mut Space
}

/// The world with a number. Callers borrow it for one statement at a time, so a subscriber that
/// enters the module again finds no borrow held.
#[inline(always)]
unsafe fn world(index: u32) -> *mut World {
    *(*space())
        .worlds
        .get_unchecked(index as usize & (MAX_WORLDS - 1))
}

/// The world that owns the page of an entity's id, or null.
#[inline(always)]
unsafe fn world_of(entity: u32) -> *mut World {
    let owner = *(*space())
        .owners
        .get_unchecked(((entity & ID_MASK) >> 10) as usize);
    *(*space()).worlds.get_unchecked(owner as usize)
}

pub(crate) unsafe fn create_world() -> *mut World {
    let worlds = &mut (*space()).worlds;
    // Zero stands for no world in the table of page owners.
    let index = match (1..MAX_WORLDS).find(|&index| worlds[index].is_null()) {
        Some(index) => index,
        None => core::arch::wasm32::unreachable(),
    };
    let world = alloc_zeroed(Layout::new::<World>()) as *mut World;
    worlds[index] = world;
    World::start(world, index as u32);
    world
}

/// Ends every world and returns all memory to the heap. Every address handed out before is
/// invalid afterwards. Returns the address of the table of page owners.
#[no_mangle]
pub extern "C" fn k_reset() -> *mut Space {
    unsafe {
        heap::reset();
        core::ptr::write_bytes(space(), 0, 1);
        addr_of_mut!((*space()).free).write(Vec::new());
    }
    space()
}

/// Returns the address of the new world header.
#[no_mangle]
pub extern "C" fn k_world_create() -> *mut World {
    unsafe { create_world() }
}

#[no_mangle]
pub extern "C" fn k_world_destroy(index: u32) {
    unsafe {
        let ended = world(index);
        if ended.is_null() {
            return;
        }
        (*space()).worlds[index as usize] = core::ptr::null_mut();
        World::end(ended);
    }
}

/// The entity that holds the world's own traits. No query matches it.
#[no_mangle]
pub extern "C" fn k_world_entity(index: u32) -> u32 {
    unsafe { (*world(index)).world_entity }
}

#[no_mangle]
pub extern "C" fn k_trait(index: u32, fields: usize, sparse: bool) -> u32 {
    unsafe { (*world(index)).register_trait(fields, sparse) }
}

/// Where to write the values a trait's fields start with.
#[no_mangle]
pub extern "C" fn k_defaults(index: u32, trait_id: usize) -> *mut f64 {
    unsafe {
        (&mut (*world(index)).traits)[trait_id]
            .defaults
            .as_mut_ptr()
    }
}

/// Spawns with the traits listed in the header's scratch.
#[no_mangle]
pub extern "C" fn k_spawn(index: u32, count: usize) -> u32 {
    unsafe { ops::spawn(world(index), count) }
}

#[no_mangle]
pub extern "C" fn k_add(entity: u32, trait_id: u32) {
    unsafe {
        let world = world_of(entity);
        if !world.is_null() {
            ops::add(world, entity, trait_id, core::ptr::null());
        }
    }
}

/// Adds a trait with the values in the header of the entity's world.
#[no_mangle]
pub extern "C" fn k_add_values(entity: u32, trait_id: u32) {
    unsafe {
        let world = world_of(entity);
        if !world.is_null() {
            ops::add(world, entity, trait_id, (*world).header.values.as_ptr());
        }
    }
}

#[no_mangle]
pub extern "C" fn k_remove(entity: u32, trait_id: u32) {
    unsafe {
        let world = world_of(entity);
        if !world.is_null() {
            ops::remove(world, entity, trait_id);
        }
    }
}

#[no_mangle]
pub extern "C" fn k_destroy(entity: u32) {
    unsafe {
        let world = world_of(entity);
        if !world.is_null() {
            ops::destroy(world, entity);
        }
    }
}

#[no_mangle]
pub extern "C" fn k_alive(entity: u32) -> u32 {
    unsafe {
        let world = world_of(entity);
        (!world.is_null() && (*world).is_alive(entity)) as u32
    }
}

/// Reports a write to a trait that has change observers.
#[no_mangle]
pub extern "C" fn k_changed(entity: u32, trait_id: u32) {
    unsafe {
        let world = world_of(entity);
        if !world.is_null() {
            ops::changed(world, entity, trait_id);
        }
    }
}

/// Applies the command log. A host calls it when it closes the outermost scope itself.
#[no_mangle]
pub extern "C" fn k_settle(index: u32) {
    unsafe { ops::settle(world(index)) }
}

/// Creates a query from the header's scratch: the required traits, the excluded traits, the `Or`
/// traits, then for each tracking group its kind, its length and its traits.
#[no_mangle]
pub extern "C" fn k_query(index: u32, all: usize, none: usize, any: usize, groups: usize) -> u32 {
    unsafe {
        let world = world(index);
        let scratch = &(*world).header.scratch;
        let required = scratch[..all].to_vec();
        let excluded = scratch[all..all + none].to_vec();
        let mut at = all + none;
        let alternatives = scratch[at..at + any].to_vec();
        at += any;
        let mut tracked = Vec::new();
        for _ in 0..groups {
            let count = scratch[at + 1] as usize;
            tracked.push((scratch[at], scratch[at + 2..at + 2 + count].to_vec()));
            at += 2 + count;
        }
        (*world).create_query(&required, &excluded, &alternatives, &tracked)
    }
}

/// Matching tables, exposed rows and the row filter flag.
#[no_mangle]
pub extern "C" fn k_query_header(index: u32, query: usize) -> *const Query {
    unsafe { &*(&(*world(index)).queries)[query] as *const Query }
}

/// Exposes the batch a tracking query has collected and starts the next one.
#[no_mangle]
pub extern "C" fn k_consume(index: u32, query: usize) {
    unsafe { (*world(index)).consume(query) }
}

/// Adds or removes a subscriber to a trait event, to a query, or to spawns and destroys.
#[no_mangle]
pub extern "C" fn k_subscribe(index: u32, kind: u32, target: usize, delta: i32) {
    unsafe { (*world(index)).subscribe(kind, target, delta) }
}
