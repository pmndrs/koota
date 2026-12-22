//! The squads scenario from benches/scenarios/squads.

mod bevy;
mod flecs;

use crate::{Engine, Membership, Scenario, hash};

pub trait Squads {
    fn transfer(&mut self);
    fn advance(&mut self);
    fn steer(&mut self);
    fn movement(&mut self);
    fn resupply(&mut self);
    /// Position and health of a unit by its place in the spawn order.
    fn unit(&mut self, index: usize) -> (f64, f64, f64);
    /// Tables or archetypes that hold units.
    fn tables(&mut self) -> usize;

    fn frame(&mut self) {
        self.transfer();
        self.advance();
        self.steer();
        self.movement();
        self.resupply();
    }
}

/// Decides who is in which squad, shared so every engine makes the same moves.
pub struct Roster {
    pub count: usize,
    pub squad_of: Vec<usize>,
    frames: usize,
}

impl Roster {
    fn new(count: usize) -> Self {
        let squad_of = (0..count)
            .map(|i| hash(i, 0x9e3779b1) % (count / 16))
            .collect();
        Self {
            count,
            squad_of,
            frames: 0,
        }
    }

    pub fn kind(&self, index: usize, kinds: usize) -> usize {
        hash(index, 0x85ebca6b) % kinds
    }

    /// Calls back with each unit that moves this frame and its next squad.
    pub fn transfers(&mut self, mut apply: impl FnMut(usize, usize)) {
        let mask = self.count - 1;
        let share = self.count / 32;
        let base = (self.frames * share) & mask;
        self.frames = (self.frames + 1) & mask;
        for i in 0..share {
            let index = ((base + i) * 2731) & mask;
            let next = (self.squad_of[index] + 5) % (self.count / 16);
            self.squad_of[index] = next;
            apply(index, next);
        }
    }
}

struct Run {
    squads: Box<dyn Squads>,
    count: usize,
}

pub const PARTS: &[&str] = &["frame", "transfer", "steer", "move", "resupply"];

pub fn create(
    engine: Engine,
    count: usize,
    kinds: usize,
    membership: Membership,
) -> Box<dyn Scenario> {
    let roster = Roster::new(count);
    let squads = match engine {
        Engine::Flecs => flecs::create(roster, kinds, membership),
        Engine::Bevy => bevy::create(roster, kinds, membership),
    };
    Box::new(Run { squads, count })
}

impl Scenario for Run {
    fn run(&mut self, part: usize) {
        match part {
            0 => self.squads.frame(),
            1 => self.squads.transfer(),
            2 => self.squads.steer(),
            3 => self.squads.movement(),
            _ => self.squads.resupply(),
        }
    }

    fn checksum(&mut self) -> f64 {
        let mut sum = 0.0;
        for i in 0..self.count {
            let (x, y, health) = self.squads.unit(i);
            sum += x + y * 2.0 + health * 3.0;
        }
        sum
    }

    fn tables(&mut self) -> usize {
        self.squads.tables()
    }
}
