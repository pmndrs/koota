//! The movement scenario from benches/scenarios/movement.

mod bevy;

use crate::flecs::{FlecsScenario, Functions};
use crate::{Engine, Membership, Scenario};
use std::ffi::{c_int, c_void};

unsafe extern "C" {
    fn movement_create(count: usize, kinds: usize, membership: c_int) -> *mut c_void;
    fn movement_run(world: *mut c_void, part: usize);
    fn movement_checksum(world: *mut c_void) -> f64;
    fn movement_tables(world: *mut c_void) -> usize;
    fn movement_destroy(world: *mut c_void);
}

pub const PARTS: &[&str] = &["frame", "accelerate", "move", "sync"];

pub fn create(
    engine: Engine,
    count: usize,
    kinds: usize,
    membership: Membership,
) -> Box<dyn Scenario> {
    match engine {
        Engine::Flecs => Box::new(FlecsScenario {
            world: unsafe { movement_create(count, kinds, membership as c_int) },
            functions: Functions {
                run: movement_run,
                checksum: movement_checksum,
                tables: movement_tables,
                destroy: movement_destroy,
            },
        }),
        Engine::Bevy => bevy::create(count, kinds, membership),
    }
}
