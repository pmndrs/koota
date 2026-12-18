//! The entry points of the engine, for the host and for Rust systems alike. They own what Koota's
//! entry points own: the defer scope around an operation and its subscribers, and applying the
//! command log when the outermost scope ends.
//!
//! The host may enter the module again from a subscriber. So a world is borrowed for one
//! statement at a time here and never across a call to the host.

use crate::world::{World, ADD, DESTROY, REMOVE};

#[link(wasm_import_module = "env")]
extern "C" {
    /// Calls the subscribers of an event of a world.
    fn emit(world: u32, kind: u32, entity: u32, target: u32);
}

/// Hands queued events to the host in order. One that arrives meanwhile joins the same pass.
#[cold]
unsafe fn deliver(w: *mut World) {
    if (*w).delivering {
        return;
    }
    (*w).delivering = true;
    let index = (*w).header.index;
    let mut head = 0;
    while head < (*w).events.len() {
        let events = &(*w).events;
        let (kind, entity, target) = (events[head], events[head + 1], events[head + 2]);
        head += 3;
        emit(index, kind, entity, target);
    }
    (*w).events.clear();
    (*w).delivering = false;
}

/// Changes to table rows wait for the outermost scope to end.
#[inline(always)]
pub unsafe fn begin_defer(w: *mut World) {
    (*w).header.defer_depth += 1;
}

#[inline(always)]
pub unsafe fn end_defer(w: *mut World) {
    if !(*w).events.is_empty() {
        deliver(w);
    }
    (*w).header.defer_depth -= 1;
    if (*w).header.defer_depth == 0 && (*w).header.unsettled != 0 {
        settle(w);
    }
}

/// Ends the scope of an operation that found none open.
#[inline(always)]
unsafe fn end_root(w: *mut World) {
    if !(*w).events.is_empty() {
        deliver(w);
    }
    (*w).header.defer_depth = 0;
    if (*w).header.unsettled != 0 {
        settle(w);
    }
}

/// Applies the command log in call order. Subscribers append to it while it runs.
#[cold]
pub unsafe fn settle(w: *mut World) {
    (*w).header.defer_depth += 1;
    let mut head = 0;
    while head < (*w).commands.len() {
        (*w).apply_command(head);
        head += 4;
        if !(*w).events.is_empty() {
            deliver(w);
        }
    }
    (*w).commands.clear();
    (*w).command_values.clear();
    (*w).spawn_traits.clear();
    (*w).header.unsettled = 0;
    (*w).header.defer_depth -= 1;
}

/// Spawns with the traits listed in the header's scratch.
#[inline]
pub unsafe fn spawn(w: *mut World, count: usize) -> u32 {
    let entity = (*w).spawn(count);
    if (*w).header.defer_depth == 0 {
        (*w).header.defer_depth = 1;
        end_root(w);
    }
    entity
}

#[inline]
pub unsafe fn spawn_with(w: *mut World, traits: &[u32]) -> u32 {
    let entity = (*w).spawn_with(traits);
    if (*w).header.defer_depth == 0 {
        (*w).header.defer_depth = 1;
        end_root(w);
    }
    entity
}

/// Adds a trait with the given values, or its defaults when they are null.
#[inline]
pub unsafe fn add(w: *mut World, entity: u32, trait_id: u32, values: *const f64) {
    if (*w).header.defer_depth != 0 {
        (*w).defer(ADD, entity, trait_id, values);
        return;
    }
    (*w).header.defer_depth = 1;
    (*w).apply_add(entity, trait_id as usize, values);
    end_root(w);
}

#[inline]
pub unsafe fn remove(w: *mut World, entity: u32, trait_id: u32) {
    if (*w).header.defer_depth != 0 {
        (*w).defer(REMOVE, entity, trait_id, core::ptr::null());
        return;
    }
    (*w).header.defer_depth = 1;
    (*w).apply_remove(entity, trait_id as usize);
    end_root(w);
}

#[inline]
pub unsafe fn destroy(w: *mut World, entity: u32) {
    if (*w).header.defer_depth != 0 {
        (*w).defer(DESTROY, entity, 0, core::ptr::null());
        return;
    }
    (*w).header.defer_depth = 1;
    (*w).apply_destroy(entity);
    end_root(w);
}

/// Reports a write to the tracking queries and subscribers of a trait.
#[inline]
pub unsafe fn changed(w: *mut World, entity: u32, trait_id: u32) {
    begin_defer(w);
    (*w).apply_change(entity, trait_id as usize);
    end_defer(w);
}
