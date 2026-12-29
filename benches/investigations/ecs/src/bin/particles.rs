#![allow(dead_code)]
//! scenarios/particles. Variants: `plain`, `steady`, `heavy`, `one kind`, `12 kinds`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 32,
    pinned: |_, _| None,
    decimals: None,
};

/// The fields a particle carries that no walk reads: 14 of them, or two of one of so many kinds.
enum Extras {
    None,
    Heavy,
    Kind(usize),
}

/// The side of the scenario that no engine owns: what a variant changes and what a check expects.
struct Plan {
    count: usize,
    /// The particles born each frame, which sets how many are alive.
    born: usize,
    /// Steady keeps every particle and resets its age and heat.
    steady: bool,
    extras: Extras,
    spawned: usize,
}

impl Plan {
    fn new(count: usize, variant: &str) -> Self {
        Self {
            count,
            born: count / 32,
            steady: variant == "steady",
            extras: match variant {
                "heavy" => Extras::Heavy,
                "one kind" | "12 kinds" => Extras::Kind(harness::kinds_in(variant)),
                _ => Extras::None,
            },
            spawned: 0,
        }
    }

    /// The particles a steady world starts with, each with its age and the heat it holds if any.
    /// After emission the walks see sixteen ages and four groups of hot particles.
    fn fill(&self, mut spawn: impl FnMut(usize, f64, Option<f64>)) {
        if !self.steady {
            return;
        }
        for i in 0..16 * self.born {
            let heat = (i < 4 * (self.born / 2)).then(|| 1. + (i % 4) as f64);
            spawn(i, (i % 16) as f64, heat);
        }
    }

    /// Only the dynamic variants lose the oldest particles and the last frame of heat. Takes the
    /// particles that move, the hot ones and the sum of every y.
    fn check(&self, moving: usize, hot: usize, y: f64) {
        let (ages, heats) = if self.steady { (16, 4) } else { (15, 3) };
        assert_eq!(moving, ages * self.born);
        assert_eq!(hot, heats * (self.born / 2));
        // The surviving ages 1 to 15 sum to 120. A steady particle keeps moving across resets.
        if !self.steady {
            assert_eq!(y, 0.25 * self.born as f64 * 120.);
        }
    }
}

mod bevy {
    use crate::harness::{kind_of, with_kind};
    use crate::{Extras, Plan};
    use bevy_ecs::prelude::*;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Age {
        frames: f64,
    }
    /// Heat comes and goes on a live particle. It is stored by entity, which is the storage Bevy
    /// has for such a component, so setting a particle alight moves no row.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Heat {
        value: f64,
    }

    // What a heavy particle carries and no walk reads
    #[derive(Component)]
    struct Size {
        value: f64,
    }
    #[derive(Component)]
    struct Color {
        r: f64,
        g: f64,
        b: f64,
        a: f64,
    }
    #[derive(Component)]
    struct Flutter {
        phase: f64,
        sway: f64,
        drag: f64,
    }
    #[derive(Component)]
    struct Shimmer {
        phase: f64,
        speed: f64,
        base: f64,
        r: f64,
        g: f64,
        b: f64,
    }

    pub struct Sim {
        world: World,
        plan: Plan,
        newborn: Vec<Entity>,
        pending: Vec<Entity>,
        moving: QueryState<(&'static mut Position, &'static Velocity)>,
        hot: QueryState<(Entity, &'static mut Heat)>,
        aging: QueryState<(Entity, &'static mut Age)>,
    }

    impl Sim {
        fn emit(&mut self) {
            let Self {
                world,
                plan,
                newborn,
                ..
            } = self;
            // Last frame's newborns are alive, so setting them alight changes a live entity.
            for &particle in newborn.iter().step_by(2) {
                world.entity_mut(particle).insert(Heat { value: 4. });
            }
            newborn.clear();
            for i in 0..plan.born {
                let light = (
                    Position {
                        x: i as f64 + 0.5,
                        y: 0.,
                    },
                    Velocity { x: 0.5, y: 0.25 },
                    Age { frames: 0. },
                );
                newborn.push(match plan.extras {
                    Extras::Heavy => {
                        let extras = (
                            Size { value: 1. },
                            Color {
                                r: 1.,
                                g: 1.,
                                b: 1.,
                                a: 1.,
                            },
                            Flutter {
                                phase: 0.,
                                sway: 0.,
                                drag: 0.,
                            },
                            Shimmer {
                                phase: 0.,
                                speed: 0.,
                                base: 1.,
                                r: 1.,
                                g: 1.,
                                b: 1.,
                            },
                        );
                        world.spawn((light, extras)).id()
                    }
                    Extras::Kind(kinds) => {
                        with_kind!(kind_of(plan.spawned, kinds), |shape, material| {
                            world.spawn((light, shape, material)).id()
                        })
                    }
                    Extras::None => world.spawn(light).id(),
                });
                plan.spawned = (plan.spawned + 1) & (plan.count - 1);
            }
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let mut world = World::new();
            let plan = Plan::new(count, variant);
            plan.fill(|i, frames, heat| {
                let mut particle = world.spawn((
                    Position {
                        x: i as f64 + 0.5,
                        y: 0.,
                    },
                    Velocity { x: 0.5, y: 0.25 },
                    Age { frames },
                ));
                if let Some(value) = heat {
                    particle.insert(Heat { value });
                }
            });
            Self {
                moving: world.query(),
                hot: world.query(),
                aging: world.query(),
                world,
                plan,
                newborn: Vec::new(),
                pending: Vec::new(),
            }
        }

        fn frame(&mut self) {
            if !self.plan.steady {
                self.emit();
            }
            let Self {
                world,
                plan,
                pending,
                moving,
                hot,
                aging,
                ..
            } = self;
            moving.iter_mut(world).for_each(|(mut position, velocity)| {
                *position = Position {
                    x: position.x + velocity.x,
                    y: position.y + velocity.y,
                };
            });
            hot.iter_mut(world).for_each(|(particle, mut heat)| {
                heat.value -= 1.;
                if heat.value != 0. {
                    return;
                }
                if plan.steady {
                    heat.value = 4.;
                } else {
                    pending.push(particle);
                }
            });
            for particle in pending.drain(..) {
                world.entity_mut(particle).remove::<Heat>();
            }
            aging.iter_mut(world).for_each(|(particle, mut age)| {
                age.frames += 1.;
                if age.frames != 16. {
                    return;
                }
                if plan.steady {
                    age.frames = 0.;
                } else {
                    pending.push(particle);
                }
            });
            for particle in pending.drain(..) {
                world.despawn(particle);
            }
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sums = vec![0.; 4];
            for (position, heat) in self
                .world
                .query::<(&Position, Option<&Heat>)>()
                .iter(&self.world)
            {
                sums[0] += 1.;
                sums[1] += position.x;
                sums[2] += position.y;
                sums[3] += heat.map_or(0., |heat| heat.value);
            }
            sums
        }

        fn check(&mut self) {
            let moving = self
                .world
                .query::<(&Position, &Velocity)>()
                .iter(&self.world)
                .count();
            let hot = self.world.query::<&Heat>().iter(&self.world).count();
            let mut y = 0.;
            for position in self.world.query::<&Position>().iter(&self.world) {
                y += position.y;
            }
            self.plan.check(moving, hot, y);
        }
    }
}

mod flecs {
    use crate::harness::{kind_of, spawn, with_kind};
    use crate::{Extras, Plan};
    use flecs_ecs::prelude::*;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Age {
        frames: f64,
    }
    /// Heat comes and goes on a live particle.
    #[derive(Component)]
    struct Heat {
        value: f64,
    }

    // What a heavy particle carries and no walk reads
    #[derive(Component)]
    struct Size {
        value: f64,
    }
    #[derive(Component)]
    struct Color {
        r: f64,
        g: f64,
        b: f64,
        a: f64,
    }
    #[derive(Component)]
    struct Flutter {
        phase: f64,
        sway: f64,
        drag: f64,
    }
    #[derive(Component)]
    struct Shimmer {
        phase: f64,
        speed: f64,
        base: f64,
        r: f64,
        g: f64,
        b: f64,
    }

    pub struct Sim {
        plan: Plan,
        newborn: Vec<Entity>,
        pending: Vec<Entity>,
        moving: Query<(&'static mut Position, &'static Velocity)>,
        hot: Query<&'static mut Heat>,
        aging: Query<&'static mut Age>,
        world: World,
    }

    impl Sim {
        fn emit(&mut self) {
            let Self {
                world,
                plan,
                newborn,
                ..
            } = self;
            // Last frame's newborns are alive, so setting them alight changes a live entity.
            for &particle in newborn.iter().step_by(2) {
                world.entity_from_id(particle).set(Heat { value: 4. });
            }
            newborn.clear();
            for i in 0..plan.born {
                let position = Position {
                    x: i as f64 + 0.5,
                    y: 0.,
                };
                let velocity = Velocity { x: 0.5, y: 0.25 };
                let age = Age { frames: 0. };
                newborn.push(match plan.extras {
                    Extras::Heavy => spawn!(
                        world,
                        position,
                        velocity,
                        age,
                        Size { value: 1. },
                        Color {
                            r: 1.,
                            g: 1.,
                            b: 1.,
                            a: 1.
                        },
                        Flutter {
                            phase: 0.,
                            sway: 0.,
                            drag: 0.
                        },
                        Shimmer {
                            phase: 0.,
                            speed: 0.,
                            base: 1.,
                            r: 1.,
                            g: 1.,
                            b: 1.
                        }
                    ),
                    Extras::Kind(kinds) => {
                        with_kind!(kind_of(plan.spawned, kinds), |shape, material| {
                            spawn!(world, position, velocity, age, shape, material)
                        })
                    }
                    Extras::None => spawn!(world, position, velocity, age),
                });
                plan.spawned = (plan.spawned + 1) & (plan.count - 1);
            }
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let world = World::new();
            let plan = Plan::new(count, variant);
            plan.fill(|i, frames, heat| {
                let position = Position {
                    x: i as f64 + 0.5,
                    y: 0.,
                };
                let velocity = Velocity { x: 0.5, y: 0.25 };
                match heat {
                    Some(value) => {
                        spawn!(world, position, velocity, Age { frames }, Heat { value })
                    }
                    None => spawn!(world, position, velocity, Age { frames }),
                };
            });
            Self {
                moving: world.query().set_cached().build(),
                hot: world.query().set_cached().build(),
                aging: world.query().set_cached().build(),
                plan,
                newborn: Vec::new(),
                pending: Vec::new(),
                world,
            }
        }

        fn frame(&mut self) {
            if !self.plan.steady {
                self.emit();
            }
            let Self {
                world,
                plan,
                pending,
                moving,
                hot,
                aging,
                ..
            } = self;
            moving.each(|(position, velocity)| {
                position.x += velocity.x;
                position.y += velocity.y;
            });
            hot.each_entity(|particle, heat| {
                heat.value -= 1.;
                if heat.value != 0. {
                    return;
                }
                if plan.steady {
                    heat.value = 4.;
                } else {
                    pending.push(particle.id());
                }
            });
            for particle in pending.drain(..) {
                world.entity_from_id(particle).remove(Heat::id());
            }
            aging.each_entity(|particle, age| {
                age.frames += 1.;
                if age.frames != 16. {
                    return;
                }
                if plan.steady {
                    age.frames = 0.;
                } else {
                    pending.push(particle.id());
                }
            });
            for particle in pending.drain(..) {
                world.entity_from_id(particle).destruct();
            }
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sums = vec![0.; 4];
            self.world
                .new_query::<(&Position, Option<&Heat>)>()
                .each(|(position, heat)| {
                    sums[0] += 1.;
                    sums[1] += position.x;
                    sums[2] += position.y;
                    sums[3] += heat.map_or(0., |heat| heat.value);
                });
            sums
        }

        fn check(&mut self) {
            let moving = self.world.new_query::<(&Position, &Velocity)>().count();
            let hot = self.world.new_query::<&Heat>().count();
            let mut y = 0.;
            self.world
                .new_query::<&Position>()
                .each(|position| y += position.y);
            self.plan.check(moving as usize, hot as usize, y);
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
