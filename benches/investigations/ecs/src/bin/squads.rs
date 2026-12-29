#![allow(dead_code)]
//! scenarios/squads. Variants: `one kind`, `12 kinds`, with the squad held by a relation.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| {
        Some(if count == 512 {
            156832.98416872844
        } else {
            70033854.1201963
        })
    },
    decimals: None,
};

/// The side of the frame that no engine owns: which unit changes squad and where it goes.
struct Plan {
    count: usize,
    squads: usize,
    squad_of: Vec<usize>,
    frames: usize,
}

impl Plan {
    fn new(count: usize) -> Self {
        let squads = count / 16;
        Self {
            count,
            squads,
            // Squads are mixed, so units that share a squad are not neighbors.
            squad_of: (0..count)
                .map(|i| (harness::imul(i + 1, 0x9e3779b1) >> 8) as usize % squads)
                .collect(),
            frames: 0,
        }
    }

    /// The units transferred this frame, each with its next squad.
    fn transfer(&mut self, mut hand: impl FnMut(usize, usize)) {
        let mask = self.count - 1;
        let f = self.frames;
        self.frames = (f + 1) & mask;
        for i in 0..self.count / 32 {
            let index = ((((f * (self.count / 32)) & mask) + i) * 2731) & mask;
            let next = (self.squad_of[index] + 5) % self.squads;
            self.squad_of[index] = next;
            hand(index, next);
        }
    }
}

mod bevy {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, with_kind};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;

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
    struct Health(f64);
    #[derive(Component)]
    struct Rally {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Supply(f64);

    #[derive(Component)]
    #[relationship(relationship_target = Members)]
    struct MemberOf(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = MemberOf)]
    struct Members(Vec<Entity>);

    type Steer = (
        Query<'static, 'static, (&'static Position, &'static mut Velocity, &'static MemberOf)>,
        Query<'static, 'static, &'static Rally>,
    );
    type Resupply = (
        Query<'static, 'static, (&'static Supply, &'static Members)>,
        Query<'static, 'static, &'static mut Health>,
    );

    pub struct Sim {
        world: World,
        plan: Plan,
        squads: Vec<Entity>,
        units: Vec<Entity>,
        advance: QueryState<&'static mut Rally>,
        steer: SystemState<Steer>,
        moving: QueryState<(&'static mut Position, &'static Velocity)>,
        resupply: SystemState<Resupply>,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let mut world = World::new();
            let plan = Plan::new(count);
            let squads: Vec<Entity> = (0..plan.squads)
                .map(|i| {
                    let rally = Rally {
                        x: i as f64 + 0.5,
                        y: i as f64 * 0.5 + 0.25,
                    };
                    world.spawn((rally, Supply(i as f64 + 0.5))).id()
                })
                .collect();
            let units = (0..count)
                .map(|i| {
                    let position = Position {
                        x: i as f64 + 0.5,
                        y: 0.25,
                    };
                    let velocity = Velocity { x: 0.5, y: 0.5 };
                    let squad = MemberOf(squads[plan.squad_of[i]]);
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        world
                            .spawn((position, velocity, Health(100.5), shape, material, squad))
                            .id()
                    })
                })
                .collect();
            Self {
                advance: world.query(),
                steer: SystemState::new(&mut world),
                moving: world.query(),
                resupply: SystemState::new(&mut world),
                world,
                plan,
                squads,
                units,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                squads,
                units,
                advance,
                steer,
                moving,
                resupply,
            } = self;
            plan.transfer(|index, next| {
                world
                    .entity_mut(units[index])
                    .insert(MemberOf(squads[next]));
            });

            // One borrow for both fields, so the write is recorded once and not once per field.
            advance.iter_mut(world).for_each(|mut rally| {
                let rally = &mut *rally;
                rally.x += 1.;
                rally.y += 0.5;
            });

            let (mut steered, rallies) = steer.get_mut(world).unwrap();
            steered
                .iter_mut()
                .for_each(|(position, mut velocity, squad)| {
                    let rally = rallies.get(squad.0).unwrap();
                    *velocity = Velocity {
                        x: (rally.x - position.x) * 0.125,
                        y: (rally.y - position.y) * 0.125,
                    };
                });

            moving.iter_mut(world).for_each(|(mut position, velocity)| {
                let position = &mut *position;
                position.x += velocity.x;
                position.y += velocity.y;
            });

            let (supplied, mut healths) = resupply.get_mut(world).unwrap();
            for &squad in squads.iter() {
                // A squad that every unit has left holds no list.
                let Ok((supply, members)) = supplied.get(squad) else {
                    continue;
                };
                let mut members = healths.iter_many_mut(members.iter());
                while let Some(member) = members.fetch_next() {
                    let mut health = member.unwrap();
                    health.0 = health.0 * 0.5 + supply.0;
                }
            }
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &unit in &self.units {
                let unit = self.world.entity(unit);
                let position = unit.get::<Position>().unwrap();
                sum += position.x + position.y * 2. + unit.get::<Health>().unwrap().0 * 3.;
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &unit) in self.units.iter().enumerate() {
                let squad = self.world.get::<MemberOf>(unit).unwrap().0;
                assert_eq!(squad, self.squads[self.plan.squad_of[i]]);
            }
            assert!(self.checksum()[0].is_finite());
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, spawn, with_kind};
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
    struct Health(f64);
    #[derive(Component, Clone)]
    struct Rally {
        x: f64,
        y: f64,
    }
    #[derive(Component, Clone)]
    struct Supply(f64);
    #[derive(Component)]
    struct MemberOf;

    pub struct Sim {
        plan: Plan,
        squads: Vec<Entity>,
        units: Vec<Entity>,
        advance: Query<&'static mut Rally>,
        steer: Query<(&'static Position, &'static mut Velocity)>,
        moving: Query<(&'static mut Position, &'static Velocity)>,
        /// Grouped by squad, so the members of one squad are walked without the others.
        resupply: Query<&'static mut Health>,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let world = World::new();
            world
                .component::<MemberOf>()
                .add_trait::<flecs::Exclusive>();
            let plan = Plan::new(count);
            let squads: Vec<Entity> = (0..plan.squads)
                .map(|i| {
                    spawn!(
                        world,
                        Rally {
                            x: i as f64 + 0.5,
                            y: i as f64 * 0.5 + 0.25,
                        },
                        Supply(i as f64 + 0.5)
                    )
                })
                .collect();
            let units = (0..count)
                .map(|i| {
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        spawn!(
                            world,
                            [(MemberOf, squads[plan.squad_of[i]])],
                            Position {
                                x: i as f64 + 0.5,
                                y: 0.25,
                            },
                            Velocity { x: 0.5, y: 0.5 },
                            Health(100.5),
                            shape,
                            material
                        )
                    })
                })
                .collect();
            Self {
                advance: world.query().set_cached().build(),
                steer: world
                    .query()
                    .with((MemberOf, flecs::Wildcard))
                    .set_cached()
                    .build(),
                moving: world.query().set_cached().build(),
                resupply: world.query().group_by(MemberOf).set_cached().build(),
                plan,
                squads,
                units,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                squads,
                units,
                advance,
                steer,
                moving,
                resupply,
            } = self;
            plan.transfer(|index, next| {
                world
                    .entity_from_id(units[index])
                    .add((MemberOf, squads[next]));
            });

            advance.each(|rally| {
                rally.x += 1.;
                rally.y += 0.5;
            });

            // The units of one squad share a table, so the squad is read once for each table.
            steer.run(|mut it| {
                while it.next() {
                    let pair = it.pair(2);
                    let Rally { x, y, .. } = pair.second_id().cloned::<&Rally>();
                    let position = it.field::<Position>(0);
                    let mut velocity = it.field_mut::<Velocity>(1);
                    for row in it.iter() {
                        velocity[row].x = (x - position[row].x) * 0.125;
                        velocity[row].y = (y - position[row].y) * 0.125;
                    }
                }
            });

            moving.each(|(position, velocity)| {
                position.x += velocity.x;
                position.y += velocity.y;
            });

            for &squad in squads.iter() {
                let supply = world.entity_from_id(squad).cloned::<&Supply>().0;
                resupply.set_group(squad).each(|health| {
                    health.0 = health.0 * 0.5 + supply;
                });
            }
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &unit in &self.units {
                self.world.entity_from_id(unit).get::<(&Position, &Health)>(
                    |(position, health)| {
                        sum += position.x + position.y * 2. + health.0 * 3.;
                    },
                );
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &unit) in self.units.iter().enumerate() {
                let squad = self.world.entity_from_id(unit).target(MemberOf, 0).unwrap();
                assert_eq!(squad.id(), self.squads[self.plan.squad_of[i]]);
            }
            assert!(self.checksum()[0].is_finite());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
