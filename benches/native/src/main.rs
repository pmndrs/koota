//! The squads scenario from benches/scenarios/squads, written for Flecs and Bevy.
//!
//! Every engine does the same work in the same order on one thread and has to reach the checksum
//! that the Koota scenario asserts. Times are medians in microseconds.

mod bevy;
mod flecs;

use std::hint::black_box;
use std::time::Instant;

/// How a unit points at its squad.
#[derive(Clone, Copy, PartialEq)]
pub enum Membership {
    /// The relation as each engine stores it by default.
    Relation,
    /// A Flecs relation that does not split tables by target.
    DontFragment,
    /// A plain field in the table, the control.
    Field,
}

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

fn hash(index: usize, factor: u32) -> usize {
    ((index as u32 + 1).wrapping_mul(factor) >> 8) as usize
}

const PARTS: [(&str, fn(&mut dyn Squads)); 5] = [
    ("frame", |s| s.frame()),
    ("transfer", |s| s.transfer()),
    ("steer", |s| s.steer()),
    ("move", |s| s.movement()),
    ("resupply", |s| s.resupply()),
];

fn checksum(squads: &mut dyn Squads, count: usize) -> f64 {
    let mut sum = 0.0;
    for i in 0..count {
        let (x, y, health) = squads.unit(i);
        sum += x + y * 2.0 + health * 3.0;
    }
    sum
}

/// One part of one variant with the samples taken so far, in microseconds per call.
struct Bench {
    squads: Box<dyn Squads>,
    part: fn(&mut dyn Squads),
    batch: usize,
    times: Vec<f64>,
}

impl Bench {
    /// Sizes a batch to take about one millisecond.
    fn new(squads: Box<dyn Squads>, part: fn(&mut dyn Squads)) -> Self {
        let mut bench = Self {
            squads,
            part,
            batch: 1,
            times: Vec::new(),
        };
        while bench.run() * (bench.batch as f64) < 1000.0 {
            bench.batch *= 2;
        }
        bench
    }

    fn run(&mut self) -> f64 {
        let start = Instant::now();
        for _ in 0..self.batch {
            (self.part)(black_box(self.squads.as_mut()));
        }
        start.elapsed().as_secs_f64() * 1e6 / self.batch as f64
    }

    /// The first run of a turn only brings the world back into the cache.
    fn sample(&mut self) {
        self.run();
        for _ in 0..3 {
            let time = self.run();
            self.times.push(time);
        }
    }

    fn median(&mut self) -> f64 {
        self.times.sort_by(f64::total_cmp);
        self.times[self.times.len() / 2]
    }
}

fn main() {
    let large = std::env::args().any(|arg| arg == "--large");
    let count = if large { 16_384 } else { 512 };
    let expected = if large { LARGE } else { 156832.98416872844 };

    type Create = fn(Roster, usize, Membership) -> Box<dyn Squads>;
    let variants: [(&str, Create, &str, Membership); 5] = [
        ("flecs", flecs::create, "relation", Membership::Relation),
        (
            "flecs",
            flecs::create,
            "dont-fragment",
            Membership::DontFragment,
        ),
        ("flecs", flecs::create, "field", Membership::Field),
        ("bevy", bevy::create, "relation", Membership::Relation),
        ("bevy", bevy::create, "field", Membership::Field),
    ];
    let mut rows = Vec::new();
    for (engine, create, name, membership) in variants {
        for kinds in [1, 12] {
            let mut tables = 0;
            let benches = PARTS.map(|(_, part)| {
                let mut squads = create(Roster::new(count), kinds, membership);
                for _ in 0..96 {
                    squads.frame();
                }
                assert_eq!(
                    checksum(squads.as_mut(), count),
                    expected,
                    "{engine} {name}"
                );
                tables = squads.tables();
                Bench::new(squads, part)
            });
            rows.push((
                format!("{engine:<8}{name:<15}{kinds:>6}{tables:>8}"),
                benches,
            ));
        }
    }

    // Every bench gets a turn in each round, so a clock that drifts slows all of them alike.
    for _ in 0..40 {
        for (_, benches) in &mut rows {
            benches.iter_mut().for_each(Bench::sample);
        }
    }

    print!(
        "{:<8}{:<15}{:>6}{:>8}",
        "engine", "squad by", "kinds", "tables"
    );
    for (name, _) in PARTS {
        print!("{name:>10}");
    }
    println!();
    for (title, benches) in &mut rows {
        print!("{title}");
        for bench in benches {
            print!("{:>10.2}", bench.median());
        }
        println!();
    }
}

const LARGE: f64 = 70033854.1201963;
