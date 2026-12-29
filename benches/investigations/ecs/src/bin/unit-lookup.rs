#![allow(dead_code)]
//! scenarios/unit-lookup. Variants: `one kind`, `12 kinds`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 32,
    pinned: |_, _| None,
    decimals: None,
};

/// The side of the frame that no engine owns: who hits whom and the mirrors the checks read.
struct Plan {
    count: usize,
    frames: usize,
    health: Vec<f64>,
    shielded: Vec<bool>,
    damage: f64,
}

impl Plan {
    fn new(count: usize) -> Self {
        Self {
            count,
            frames: 0,
            health: vec![100.; count],
            shielded: (0..count).map(|i| i % 16 == 0).collect(),
            damage: 0.,
        }
    }

    /// The frame number, which wraps so every index stays a small integer.
    fn tick(&mut self) -> usize {
        let f = self.frames;
        self.frames = (f + 1) & (self.count - 1);
        f
    }

    /// The hits of frame `f`, each an attacker and a target, added up into the damage dealt.
    fn hits(&self, f: usize, mut hit: impl FnMut(usize, usize) -> f64) -> f64 {
        let mask = self.count - 1;
        let base = (f * (self.count / 4)) & mask;
        let mut damage = 0.;
        for i in 0..self.count / 4 {
            damage += hit(((base + i) * 2731) & mask, ((base + i) * 1365 + 7) & mask);
        }
        damage
    }

    /// The units that lose a point of health in frame `f`, each with its new health.
    fn wound(&mut self, f: usize, mut write: impl FnMut(usize, f64)) {
        let mask = self.count - 1;
        let base = (f * (self.count / 256)) & mask;
        for i in 0..self.count / 256 {
            let index = ((base + i) * 3277) & mask;
            self.health[index] -= 1.;
            write(index, self.health[index]);
        }
    }

    /// The units that gain or lose a shield in frame `f`, each with whether it now holds one.
    fn shield(&mut self, f: usize, mut toggle: impl FnMut(usize, bool)) {
        let mask = self.count - 1;
        let base = (f * (self.count / 512)) & mask;
        for i in 0..self.count / 512 {
            let index = ((base + i) * 819) & mask;
            self.shielded[index] = !self.shielded[index];
            toggle(index, self.shielded[index]);
        }
    }

    /// The last frame's damage, worked out from what the units were given. Its shield changes
    /// came after the hits, so they are undone first.
    fn expected_damage(&self) -> f64 {
        let mask = self.count - 1;
        let f = self.frames.wrapping_sub(1) & mask;
        let mut before = self.shielded.clone();
        for i in 0..self.count / 512 {
            let index = ((((f * (self.count / 512)) & mask) + i) * 819) & mask;
            before[index] = !before[index];
        }
        self.hits(f, |attacker, target| {
            let block = if before[target] { 2. } else { 0. };
            5. + (attacker & 7) as f64 - (target & 3) as f64 - block
        })
    }
}

mod bevy {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, with_kind};
    use bevy_ecs::prelude::*;

    #[derive(Component)]
    struct Stats {
        attack: f64,
        defense: f64,
    }
    #[derive(Component)]
    struct Health {
        value: f64,
    }
    /// A shield comes and goes on a live unit. It is stored by entity, which is the storage Bevy has
    /// for such a component.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Shield {
        block: f64,
    }

    pub struct Sim {
        world: World,
        plan: Plan,
        units: Vec<Entity>,
        attackers: QueryState<&'static Stats>,
        targets: QueryState<(&'static Stats, Option<&'static Shield>)>,
        wounded: QueryState<&'static mut Health>,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let mut world = World::new();
            let plan = Plan::new(count);
            let units: Vec<Entity> = (0..count)
                .map(|i| {
                    let stats = Stats {
                        attack: 5. + (i & 7) as f64,
                        defense: (i & 3) as f64,
                    };
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        world
                            .spawn((stats, Health { value: 100. }, shape, material))
                            .id()
                    })
                })
                .collect();
            for i in (0..count).step_by(16) {
                world.entity_mut(units[i]).insert(Shield { block: 2. });
            }
            Self {
                attackers: world.query(),
                targets: world.query(),
                wounded: world.query(),
                world,
                plan,
                units,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                units,
                attackers,
                targets,
                wounded,
            } = self;
            let f = plan.tick();
            // A system reads and writes other entities through its queries.
            let attackers = attackers.query(world);
            let targets = targets.query(world);
            plan.damage = plan.hits(f, |attacker, target| {
                let attacker = attackers.get(units[attacker]).unwrap();
                let (target, shield) = targets.get(units[target]).unwrap();
                let mut dealt = attacker.attack - target.defense;
                if let Some(shield) = shield {
                    dealt -= shield.block;
                }
                dealt
            });
            let mut wounded = wounded.query_mut(&mut *world);
            plan.wound(f, |index, value| {
                wounded.get_mut(units[index]).unwrap().value = value;
            });
            plan.shield(f, |index, on| {
                let mut unit = world.entity_mut(units[index]);
                if on {
                    unit.insert(Shield { block: 2. });
                } else {
                    unit.remove::<Shield>();
                }
            });
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sums = vec![self.plan.damage, 0., 0., 0.];
            for (i, &unit) in self.units.iter().enumerate() {
                let unit = self.world.entity(unit);
                sums[1] += (i + 1) as f64 * unit.get::<Health>().unwrap().value;
                if let Some(shield) = unit.get::<Shield>() {
                    sums[2] += (i + 1) as f64;
                    sums[3] += shield.block;
                }
            }
            sums
        }

        fn check(&mut self) {
            for (i, &unit) in self.units.iter().enumerate() {
                let unit = self.world.entity(unit);
                assert_eq!(unit.get::<Health>().unwrap().value, self.plan.health[i]);
                assert_eq!(unit.contains::<Shield>(), self.plan.shielded[i]);
            }
            assert_eq!(self.plan.damage, self.plan.expected_damage());
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, spawn, with_kind};
    use flecs_ecs::prelude::*;

    #[derive(Component, Clone)]
    struct Stats {
        attack: f64,
        defense: f64,
    }
    #[derive(Component)]
    struct Health {
        value: f64,
    }
    #[derive(Component, Clone)]
    struct Shield {
        block: f64,
    }

    pub struct Sim {
        plan: Plan,
        units: Vec<Entity>,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let world = World::new();
            let plan = Plan::new(count);
            let units: Vec<Entity> = (0..count)
                .map(|i| {
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        spawn!(
                            world,
                            Stats {
                                attack: 5. + (i & 7) as f64,
                                defense: (i & 3) as f64,
                            },
                            Health { value: 100. },
                            shape,
                            material
                        )
                    })
                })
                .collect();
            for i in (0..count).step_by(16) {
                world.entity_from_id(units[i]).set(Shield { block: 2. });
            }
            Self { plan, units, world }
        }

        fn frame(&mut self) {
            let Self { world, plan, units } = self;
            let f = plan.tick();
            plan.damage = plan.hits(f, |attacker, target| {
                let attack = world
                    .entity_from_id(units[attacker])
                    .cloned::<&Stats>()
                    .attack;
                let (stats, shield) = world
                    .entity_from_id(units[target])
                    .cloned::<(&Stats, Option<&Shield>)>();
                let mut dealt = attack - stats.defense;
                if let Some(shield) = shield {
                    dealt -= shield.block;
                }
                dealt
            });
            plan.wound(f, |index, value| {
                world
                    .entity_from_id(units[index])
                    .get::<&mut Health>(|health| health.value = value);
            });
            plan.shield(f, |index, on| {
                let unit = world.entity_from_id(units[index]);
                if on {
                    unit.set(Shield { block: 2. });
                } else {
                    unit.remove(Shield::id());
                }
            });
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sums = vec![self.plan.damage, 0., 0., 0.];
            for (i, &unit) in self.units.iter().enumerate() {
                self.world
                    .entity_from_id(unit)
                    .get::<(&Health, Option<&Shield>)>(|(health, shield)| {
                        sums[1] += (i + 1) as f64 * health.value;
                        if let Some(shield) = shield {
                            sums[2] += (i + 1) as f64;
                            sums[3] += shield.block;
                        }
                    });
            }
            sums
        }

        fn check(&mut self) {
            for (i, &unit) in self.units.iter().enumerate() {
                let unit = self.world.entity_from_id(unit);
                assert_eq!(
                    unit.get::<&Health>(|health| health.value),
                    self.plan.health[i]
                );
                assert_eq!(unit.has(Shield::id()), self.plan.shielded[i]);
            }
            assert_eq!(self.plan.damage, self.plan.expected_damage());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
