//! Runs a scenario that is written whole in C++.

use crate::Scenario;
use std::ffi::c_void;

/// The functions a scenario in C++ exports.
#[derive(Clone, Copy)]
pub struct Functions {
    pub run: unsafe extern "C" fn(*mut c_void, usize),
    pub checksum: unsafe extern "C" fn(*mut c_void) -> f64,
    pub tables: unsafe extern "C" fn(*mut c_void) -> usize,
    pub destroy: unsafe extern "C" fn(*mut c_void),
}

pub struct FlecsScenario {
    pub world: *mut c_void,
    pub functions: Functions,
}

impl Scenario for FlecsScenario {
    fn run(&mut self, part: usize) {
        unsafe { (self.functions.run)(self.world, part) }
    }

    fn checksum(&mut self) -> f64 {
        unsafe { (self.functions.checksum)(self.world) }
    }

    fn tables(&mut self) -> usize {
        unsafe { (self.functions.tables)(self.world) }
    }
}

impl Drop for FlecsScenario {
    fn drop(&mut self) {
        unsafe { (self.functions.destroy)(self.world) }
    }
}
