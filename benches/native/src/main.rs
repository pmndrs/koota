//! The relation scenarios from benches/scenarios, written for Flecs and Bevy.
//!
//! Every engine does the same work in the same order on one thread and has to reach the checksum
//! that the Koota scenario asserts. Times are medians in microseconds.

mod actor_parts;
mod flecs;
mod items;
mod movement;
mod squads;

use std::hint::black_box;
use std::time::Instant;

#[derive(Clone, Copy)]
pub enum Engine {
    Flecs,
    Bevy,
}

/// How an entity points at the one it belongs to.
#[derive(Clone, Copy, PartialEq)]
pub enum Membership {
    /// The relation as each engine stores it by default.
    Relation,
    /// A Flecs relation that does not split tables by target.
    DontFragment,
    /// A plain field in the table, the control.
    Field,
}

pub trait Scenario {
    /// Runs one part. The first is the whole frame.
    fn run(&mut self, part: usize);
    fn checksum(&mut self) -> f64;
    /// Tables or archetypes that hold the entities with a relation.
    fn tables(&mut self) -> usize;
}

/// Mixes an index, so entities that belong together are not neighbors.
pub fn hash(index: usize, factor: u32) -> usize {
    ((index as u32 + 1).wrapping_mul(factor) >> 8) as usize
}

/// The archetypes that hold the entities, for the scenarios in Bevy.
pub fn count_archetypes(
    world: &bevy_ecs::world::World,
    entities: &[bevy_ecs::entity::Entity],
) -> usize {
    let ids = entities
        .iter()
        .map(|&entity| world.entity(entity).archetype().id());
    ids.collect::<std::collections::HashSet<_>>().len()
}

type Create = fn(Engine, usize, usize, Membership) -> Box<dyn Scenario>;

/// The name, the parts, the checksums at both sizes after 96 frames and the scenario itself.
const SCENARIOS: [(&str, &[&str], [f64; 2], Create); 5] = [
    (
        "movement",
        movement::PARTS,
        [414293.99783409096, 435760068.8694624],
        movement::create,
    ),
    (
        "actor-parts",
        actor_parts::PARTS,
        [30263.307649013368, 27375451.153441653],
        actor_parts::create,
    ),
    (
        "squads",
        squads::PARTS,
        [156832.98416872844, 70033854.1201963],
        squads::create,
    ),
    (
        "inventory",
        items::INVENTORY,
        [3110240.5, 1312182727.0],
        items::create_inventory,
    ),
    (
        "ownership",
        items::OWNERSHIP,
        [820379.1875, 286574598.5625],
        items::create_ownership,
    ),
];

const VARIANTS: [(&str, Engine, Membership); 5] = [
    ("flecs   relation", Engine::Flecs, Membership::Relation),
    (
        "flecs   dont-fragment",
        Engine::Flecs,
        Membership::DontFragment,
    ),
    ("flecs   field", Engine::Flecs, Membership::Field),
    ("bevy    relation", Engine::Bevy, Membership::Relation),
    ("bevy    field", Engine::Bevy, Membership::Field),
];

/// One part of one variant with the samples taken so far, in microseconds per call.
struct Bench {
    scenario: Box<dyn Scenario>,
    part: usize,
    batch: usize,
    times: Vec<f64>,
}

impl Bench {
    /// Sizes a batch to take about one millisecond.
    fn new(scenario: Box<dyn Scenario>, part: usize) -> Self {
        let mut bench = Self {
            scenario,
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
            black_box(self.scenario.as_mut()).run(self.part);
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
    let args: Vec<String> = std::env::args().skip(1).collect();
    let large = args.iter().any(|arg| arg == "--large");
    let count = if large { 16_384 } else { 512 };
    let named = |name: &str| args.iter().any(|arg| arg == name);
    let all = !SCENARIOS.iter().any(|(name, ..)| named(name));

    for (name, parts, checksums, create) in SCENARIOS {
        if !all && !named(name) {
            continue;
        }
        let mut rows = Vec::new();
        for (title, engine, membership) in VARIANTS {
            // Movement has no relation, so only the rows of plain fields apply.
            if name == "movement" && membership != Membership::Field {
                continue;
            }
            for kinds in [1, 12] {
                let mut tables = 0;
                let benches: Vec<Bench> = (0..parts.len())
                    .map(|part| {
                        let mut scenario = create(engine, count, kinds, membership);
                        for _ in 0..96 {
                            scenario.run(0);
                        }
                        let checksum = scenario.checksum();
                        assert_eq!(checksum, checksums[large as usize], "{name}, {title}");
                        tables = scenario.tables();
                        Bench::new(scenario, part)
                    })
                    .collect();
                rows.push((format!("{title:<23}{kinds:>6}{tables:>8}"), benches));
            }
        }

        // Every bench gets a turn in each round, so a clock that drifts slows all of them alike.
        for _ in 0..40 {
            for (_, benches) in &mut rows {
                benches.iter_mut().for_each(Bench::sample);
            }
        }

        print!(
            "\n{:<23}{:>6}{:>8}",
            format!("{name} {count}"),
            "kinds",
            "tables"
        );
        parts.iter().for_each(|part| print!("{part:>10}"));
        println!();
        for (title, benches) in &mut rows {
            print!("{title}");
            benches
                .iter_mut()
                .for_each(|bench| print!("{:>10.2}", bench.median()));
            println!();
        }
    }
}
