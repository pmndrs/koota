//! Calls into flecs.cpp, one call per system.

use super::{Roster, Squads};
use crate::Membership;
use std::ffi::{c_int, c_void};

unsafe extern "C" {
    fn squads_create(
        count: usize,
        squad_of: *const usize,
        kind_of: *const usize,
        membership: c_int,
    ) -> *mut c_void;
    fn squads_destroy(squads: *mut c_void);
    fn squads_join(squads: *mut c_void, unit: usize, squad: usize);
    fn squads_advance(squads: *mut c_void);
    fn squads_steer(squads: *mut c_void);
    fn squads_move(squads: *mut c_void);
    fn squads_resupply(squads: *mut c_void);
    fn squads_unit(squads: *mut c_void, index: usize, out: *mut f64);
    fn squads_tables(squads: *mut c_void) -> usize;
}

struct FlecsSquads {
    roster: Roster,
    squads: *mut c_void,
}

pub fn create(roster: Roster, kinds: usize, membership: Membership) -> Box<dyn Squads> {
    let kind_of: Vec<usize> = (0..roster.count).map(|i| roster.kind(i, kinds)).collect();
    let (squad_of, kind_of) = (roster.squad_of.as_ptr(), kind_of.as_ptr());
    let squads = unsafe { squads_create(roster.count, squad_of, kind_of, membership as c_int) };
    Box::new(FlecsSquads { roster, squads })
}

impl Drop for FlecsSquads {
    fn drop(&mut self) {
        unsafe { squads_destroy(self.squads) }
    }
}

impl Squads for FlecsSquads {
    fn transfer(&mut self) {
        let squads = self.squads;
        self.roster
            .transfers(|unit, squad| unsafe { squads_join(squads, unit, squad) });
    }

    fn advance(&mut self) {
        unsafe { squads_advance(self.squads) }
    }

    fn steer(&mut self) {
        unsafe { squads_steer(self.squads) }
    }

    fn movement(&mut self) {
        unsafe { squads_move(self.squads) }
    }

    fn resupply(&mut self) {
        unsafe { squads_resupply(self.squads) }
    }

    fn unit(&mut self, index: usize) -> (f64, f64, f64) {
        let mut out = [0.0; 3];
        unsafe { squads_unit(self.squads, index, out.as_mut_ptr()) };
        (out[0], out[1], out[2])
    }

    fn tables(&mut self) -> usize {
        unsafe { squads_tables(self.squads) }
    }
}
