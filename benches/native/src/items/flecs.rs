//! Calls into flecs.cpp, one call per operation.

use super::{Items, Plan, Values, values};
use std::array::from_fn;
use std::ffi::{c_int, c_void};

unsafe extern "C" {
    fn items_create(membership: c_int) -> *mut c_void;
    fn items_destroy(items: *mut c_void);
    fn items_add_owner(items: *mut c_void, index: f64, discount: f64);
    fn items_add_item(items: *mut c_void, values: *const Values, owner: usize);
    fn items_give(items: *mut c_void, item: usize, owner: usize);
    fn items_respawn(items: *mut c_void, item: usize, values: *const Values, owner: usize);
    fn items_replace_chest(items: *mut c_void, chest: usize, values: *const Values);
    fn items_open(items: *mut c_void, owner: usize) -> f64;
    fn items_repair(items: *mut c_void, item: usize, durability: f64);
    fn items_discounted(items: *mut c_void, item: usize) -> f64;
    fn items_list(items: *mut c_void, owner: usize) -> f64;
    fn items_item(items: *mut c_void, item: usize, out: *mut f64);
    fn items_alive(items: *mut c_void) -> usize;
    fn items_tables(items: *mut c_void) -> usize;
}

struct FlecsItems {
    items: *mut c_void,
    kinds: usize,
}

pub fn create(plan: Plan) -> Box<dyn Items> {
    let items = unsafe { items_create(plan.membership as c_int) };
    let mut this = FlecsItems {
        items,
        kinds: plan.kinds,
    };
    for i in 0..plan.owner_of.len() / 16 {
        unsafe { items_add_owner(items, i as f64, 1.0 - (i % 4) as f64 * 0.125) };
    }
    for (i, &owner) in plan.owner_of.iter().enumerate() {
        unsafe { items_add_item(items, &values(i, plan.kinds), owner) };
    }
    (0..plan.chests).for_each(|chest| this.replace_chest(chest));
    Box::new(this)
}

impl Drop for FlecsItems {
    fn drop(&mut self) {
        unsafe { items_destroy(self.items) }
    }
}

impl Items for FlecsItems {
    fn give(&mut self, item: usize, owner: usize) {
        unsafe { items_give(self.items, item, owner) }
    }

    fn respawn(&mut self, item: usize, owner: usize) {
        unsafe { items_respawn(self.items, item, &values(item, self.kinds), owner) }
    }

    fn replace_chest(&mut self, chest: usize) {
        let inside: [Values; 16] = from_fn(|i| values(i, self.kinds));
        unsafe { items_replace_chest(self.items, chest, inside.as_ptr()) }
    }

    fn open(&mut self, owner: usize) -> f64 {
        unsafe { items_open(self.items, owner) }
    }

    fn repair(&mut self, item: usize, durability: f64) {
        unsafe { items_repair(self.items, item, durability) }
    }

    fn discounted(&mut self, item: usize) -> f64 {
        unsafe { items_discounted(self.items, item) }
    }

    fn list(&mut self, owner: usize) -> f64 {
        unsafe { items_list(self.items, owner) }
    }

    fn item(&mut self, item: usize) -> (f64, f64, f64, f64) {
        let mut out = [0.0; 4];
        unsafe { items_item(self.items, item, out.as_mut_ptr()) };
        (out[0], out[1], out[2], out[3])
    }

    fn alive(&mut self) -> usize {
        unsafe { items_alive(self.items) }
    }

    fn tables(&mut self) -> usize {
        unsafe { items_tables(self.items) }
    }
}
