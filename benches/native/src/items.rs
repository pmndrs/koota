//! The inventory and ownership scenarios from benches/scenarios. Both hold items that belong to an
//! owner. Inventory changes who owns what and ownership mostly reads it.

mod bevy;
mod flecs;

use crate::{Engine, Membership, Scenario, hash};

/// What an engine does with items. Places are indexes into the arrays each engine keeps.
pub trait Items {
    /// Hands an item to another owner.
    fn give(&mut self, item: usize, owner: usize);
    /// Destroys an item and spawns another in its place.
    fn respawn(&mut self, item: usize, owner: usize);
    /// Destroys a chest with everything inside it and spawns another in its place.
    fn replace_chest(&mut self, chest: usize);
    /// The price of every item of an owner times its stack, read in a walk.
    fn open(&mut self, owner: usize) -> f64;
    fn repair(&mut self, item: usize, durability: f64);
    /// The price of an item times the discount of its owner.
    fn discounted(&mut self, item: usize) -> f64;
    /// The price of every item of an owner, read one entity at a time.
    fn list(&mut self, owner: usize) -> f64;

    /// Price, stack, durability and the index of the owner.
    fn item(&mut self, item: usize) -> (f64, f64, f64, f64);
    /// Items alive, with those inside chests.
    fn alive(&mut self) -> usize;
    fn tables(&mut self) -> usize;
}

/// What the engines build at the start.
pub struct Plan {
    pub owner_of: Vec<usize>,
    pub kinds: usize,
    pub chests: usize,
    pub membership: Membership,
}

/// Values of the item in a slot. An item inside a chest takes them from its place in the chest.
#[repr(C)]
pub struct Values {
    pub price: f64,
    pub stack: f64,
    pub kind: usize,
}

pub fn values(slot: usize, kinds: usize) -> Values {
    Values {
        price: (slot % 64) as f64 + 0.5,
        stack: (slot % 8) as f64 + 1.0,
        kind: hash(slot, 0x85ebca6b) % kinds,
    }
}

struct Run {
    items: Box<dyn Items>,
    inventory: bool,
    owner_of: Vec<usize>,
    chests: usize,
    total: f64,
    /// Every part counts its own turns, so it makes the same changes alone as inside a frame.
    turns: [usize; 5],
}

fn create(
    engine: Engine,
    count: usize,
    kinds: usize,
    membership: Membership,
    inventory: bool,
) -> Box<dyn Scenario> {
    let owner_of: Vec<usize> = (0..count)
        .map(|i| hash(i, 0x9e3779b1) % (count / 16))
        .collect();
    let chests = if inventory { count / 64 } else { 0 };
    let plan = Plan {
        owner_of: owner_of.clone(),
        kinds,
        chests,
        membership,
    };
    let items = match engine {
        Engine::Flecs => flecs::create(plan),
        Engine::Bevy => bevy::create(plan),
    };
    Box::new(Run {
        items,
        inventory,
        owner_of,
        chests,
        total: 0.5,
        turns: [0; 5],
    })
}

pub const INVENTORY: &[&str] = &["frame", "trade", "turnover", "chest", "open"];

pub fn create_inventory(
    engine: Engine,
    count: usize,
    kinds: usize,
    membership: Membership,
) -> Box<dyn Scenario> {
    create(engine, count, kinds, membership, true)
}

pub const OWNERSHIP: &[&str] = &["frame", "owner of", "items of"];

pub fn create_ownership(
    engine: Engine,
    count: usize,
    kinds: usize,
    membership: Membership,
) -> Box<dyn Scenario> {
    create(engine, count, kinds, membership, false)
}

impl Run {
    fn turn(&mut self, part: usize) -> usize {
        let turn = self.turns[part];
        self.turns[part] = (turn + 1) & (self.owner_of.len() - 1);
        turn
    }

    /// The item at a step of a stride that visits every item in an order unlike the spawn order.
    fn stride(&self, step: usize, stride: usize) -> usize {
        (step * stride) & (self.owner_of.len() - 1)
    }

    fn move_owner(&mut self, item: usize, by: usize) -> usize {
        self.owner_of[item] = (self.owner_of[item] + by) % (self.owner_of.len() / 16);
        self.owner_of[item]
    }

    fn give(&mut self, turn: usize, share: usize, stride: usize) {
        let base = (turn * share) & (self.owner_of.len() - 1);
        for i in 0..share {
            let item = self.stride(base + i, stride);
            let owner = self.move_owner(item, 5);
            self.items.give(item, owner);
        }
    }

    fn inventory(&mut self, part: usize) {
        let count = self.owner_of.len();
        match part {
            0 => (1..5).for_each(|part| self.inventory(part)),
            1 => {
                let turn = self.turn(1);
                self.give(turn, count / 32, 2731);
            }
            2 => {
                let base = (self.turn(2) * (count / 64)) & (count - 1);
                for i in 0..count / 64 {
                    let item = self.stride(base + i, 1365);
                    let owner = self.move_owner(item, 3);
                    self.items.respawn(item, owner);
                }
            }
            3 => {
                let base = self.turn(3) * (count / 512);
                for i in 0..count / 512 {
                    self.items.replace_chest((base + i) % self.chests);
                }
            }
            _ => {
                let base = self.turn(4) * (count / 64);
                for i in 0..count / 64 {
                    self.total += self.items.open((base + i) % (count / 16));
                }
            }
        }
    }

    fn ownership(&mut self, part: usize) {
        let count = self.owner_of.len();
        match part {
            0 => {
                let turn = self.turn(0);
                self.give(turn, count / 512, 3277);
                let base = (turn * (count / 256)) & (count - 1);
                for i in 0..count / 256 {
                    let item = self.stride(base + i, 1365);
                    self.items.repair(item, (turn % 64) as f64 + 0.5);
                }
                self.ownership(1);
                self.ownership(2);
            }
            1 => {
                let base = (self.turn(1) * (count / 4)) & (count - 1);
                for i in 0..count / 4 {
                    self.total += self.items.discounted(self.stride(base + i, 2731));
                }
            }
            _ => {
                let base = self.turn(2) * (count / 128);
                for i in 0..count / 128 {
                    self.total += self.items.list((base + i) % (count / 16));
                }
            }
        }
    }
}

impl Scenario for Run {
    fn run(&mut self, part: usize) {
        if self.inventory {
            self.inventory(part)
        } else {
            self.ownership(part)
        }
    }

    fn checksum(&mut self) -> f64 {
        let mut sum = self.total;
        for i in 0..self.owner_of.len() {
            let (price, stack, durability, owner) = self.items.item(i);
            assert_eq!(owner, self.owner_of[i] as f64);
            sum += if self.inventory {
                price * stack * (owner + 1.0)
            } else {
                price * (owner + 1.0) + durability
            };
        }
        if self.inventory {
            sum + self.items.alive() as f64
        } else {
            sum
        }
    }

    fn tables(&mut self) -> usize {
        self.items.tables()
    }
}
