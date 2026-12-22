//! The actor parts scenario from benches/scenarios/actor-parts.

mod bevy;

use crate::flecs::{FlecsScenario, Functions};
use crate::{Engine, Membership, Scenario};
use std::ffi::{c_int, c_void};

unsafe extern "C" {
    fn actor_parts_create(count: usize, kinds: usize, membership: c_int) -> *mut c_void;
    fn actor_parts_run(world: *mut c_void, part: usize);
    fn actor_parts_checksum(world: *mut c_void) -> f64;
    fn actor_parts_tables(world: *mut c_void) -> usize;
    fn actor_parts_destroy(world: *mut c_void);
}

pub const PARTS: &[&str] = &["frame", "move", "follow", "fit"];

pub fn create(
    engine: Engine,
    count: usize,
    kinds: usize,
    membership: Membership,
) -> Box<dyn Scenario> {
    match engine {
        Engine::Flecs => Box::new(FlecsScenario {
            world: unsafe { actor_parts_create(count, kinds, membership as c_int) },
            functions: Functions {
                run: actor_parts_run,
                checksum: actor_parts_checksum,
                tables: actor_parts_tables,
                destroy: actor_parts_destroy,
            },
        }),
        Engine::Bevy => bevy::create(count, kinds, membership),
    }
}
