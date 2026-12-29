#![allow(dead_code)]
//! scenarios/actor-parts. Variants: `one kind`, `12 kinds`, with the actor held by a relation.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| {
        Some(if count == 512 {
            30263.307649013368
        } else {
            27375451.153441653
        })
    },
    decimals: None,
};

mod bevy {
    use crate::harness::{kind_of, kinds_in, with_kind};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;

    #[derive(Component)]
    struct Place {
        x: f64,
        y: f64,
        scale: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Bounds {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Local {
        x: f64,
        y: f64,
    }
    /// Where a part is in the world, which the scenario calls `World`.
    #[derive(Component)]
    struct Placed {
        x: f64,
        y: f64,
    }

    #[derive(Component)]
    #[relationship(relationship_target = Parts)]
    struct PartOf(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = PartOf)]
    struct Parts(Vec<Entity>);

    type Follow = (
        Query<'static, 'static, (&'static Local, &'static mut Placed, &'static PartOf)>,
        Query<'static, 'static, &'static Place>,
    );
    type Fit = (
        Query<'static, 'static, (&'static Place, &'static Parts, &'static mut Bounds)>,
        Query<'static, 'static, &'static Placed>,
    );

    pub struct Sim {
        world: World,
        actors: Vec<Entity>,
        parts: Vec<Entity>,
        moving: QueryState<(&'static mut Place, &'static mut Velocity)>,
        follow: SystemState<Follow>,
        fit: SystemState<Fit>,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let mut world = World::new();
            let actors: Vec<Entity> = (0..count / 8)
                .map(|i| {
                    world
                        .spawn((
                            Place {
                                x: i as f64 + 0.5,
                                y: 0.25,
                                scale: 1.5,
                            },
                            Velocity { x: 0.5, y: 0.5 },
                            Bounds { x: 0.5, y: 0.5 },
                        ))
                        .id()
                })
                .collect();
            // Parts are spawned a place at a time, so the parts of one actor are not neighbors.
            let parts = (0..actors.len() * 7)
                .map(|i| {
                    let local = Local {
                        x: (i % 5) as f64 + 0.5,
                        y: (i % 3) as f64 + 0.25,
                    };
                    let placed = Placed { x: 0.5, y: 0.5 };
                    let actor = PartOf(actors[i % actors.len()]);
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        world.spawn((local, placed, shape, material, actor)).id()
                    })
                })
                .collect();
            Self {
                moving: world.query(),
                follow: SystemState::new(&mut world),
                fit: SystemState::new(&mut world),
                world,
                actors,
                parts,
            }
        }

        fn frame(&mut self) {
            self.moving
                .iter_mut(&mut self.world)
                .for_each(|(mut place, mut velocity)| {
                    // One borrow each, so a write is recorded once and not once per field.
                    let (place, velocity) = (&mut *place, &mut *velocity);
                    velocity.x -= place.x * 0.0625;
                    velocity.y -= place.y * 0.0625;
                    place.x += velocity.x;
                    place.y += velocity.y;
                });

            let (mut parts, places) = self.follow.get_mut(&mut self.world).unwrap();
            parts.iter_mut().for_each(|(local, mut part, actor)| {
                let place = places.get(actor.0).unwrap();
                *part = Placed {
                    x: place.x + local.x * place.scale,
                    y: place.y + local.y * place.scale,
                };
            });

            // The bounds are the largest corner of the parts, which is the same in whatever order.
            let (mut fitted, placed) = self.fit.get_mut(&mut self.world).unwrap();
            for &actor in &self.actors {
                let (place, held, mut bounds) = fitted.get_mut(actor).unwrap();
                let (mut x, mut y) = (place.x, place.y);
                for part in placed.iter_many(held.iter()) {
                    let part = part.unwrap();
                    if part.x > x {
                        x = part.x;
                    }
                    if part.y > y {
                        y = part.y;
                    }
                }
                *bounds = Bounds { x, y };
            }
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &actor in &self.actors {
                let bounds = self.world.get::<Bounds>(actor).unwrap();
                sum += bounds.x + bounds.y * 2.;
            }
            for &part in &self.parts {
                let place = self.world.get::<Placed>(part).unwrap();
                sum += place.x * 3. + place.y * 4.;
            }
            vec![sum]
        }

        fn check(&mut self) {
            assert!(self.checksum()[0].is_finite());
        }
    }
}

mod flecs {
    use crate::harness::{kind_of, kinds_in, spawn, with_kind};
    use flecs_ecs::prelude::*;

    #[derive(Component, Clone)]
    struct Place {
        x: f64,
        y: f64,
        scale: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Bounds {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Local {
        x: f64,
        y: f64,
    }
    /// Where a part is in the world, which the scenario calls `World`.
    #[derive(Component)]
    struct Placed {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct PartOf;

    pub struct Sim {
        actors: Vec<Entity>,
        parts: Vec<Entity>,
        moving: Query<(&'static mut Place, &'static mut Velocity)>,
        follow: Query<(&'static Local, &'static mut Placed)>,
        /// Grouped by actor, so the parts of one actor are walked without the others.
        fit: Query<&'static Placed>,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let world = World::new();
            world.component::<PartOf>().add_trait::<flecs::Exclusive>();
            let actors: Vec<Entity> = (0..count / 8)
                .map(|i| {
                    spawn!(
                        world,
                        Place {
                            x: i as f64 + 0.5,
                            y: 0.25,
                            scale: 1.5,
                        },
                        Velocity { x: 0.5, y: 0.5 },
                        Bounds { x: 0.5, y: 0.5 }
                    )
                })
                .collect();
            // Parts are spawned a place at a time, so the parts of one actor are not neighbors.
            let parts = (0..actors.len() * 7)
                .map(|i| {
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        spawn!(
                            world,
                            [(PartOf, actors[i % actors.len()])],
                            Local {
                                x: (i % 5) as f64 + 0.5,
                                y: (i % 3) as f64 + 0.25,
                            },
                            Placed { x: 0.5, y: 0.5 },
                            shape,
                            material
                        )
                    })
                })
                .collect();
            Self {
                moving: world.query().set_cached().build(),
                follow: world
                    .query()
                    .with((PartOf, flecs::Wildcard))
                    .set_cached()
                    .build(),
                fit: world.query().group_by(PartOf).set_cached().build(),
                actors,
                parts,
                world,
            }
        }

        fn frame(&mut self) {
            self.moving.each(|(place, velocity)| {
                velocity.x -= place.x * 0.0625;
                velocity.y -= place.y * 0.0625;
                place.x += velocity.x;
                place.y += velocity.y;
            });

            // The parts of one actor share a table, so the actor is read once for each table.
            self.follow.run(|mut it| {
                while it.next() {
                    let pair = it.pair(2);
                    let actor = pair.second_id();
                    let Place { x, y, scale, .. } = actor.cloned::<&Place>();
                    let local = it.field::<Local>(0);
                    let mut part = it.field_mut::<Placed>(1);
                    for row in it.iter() {
                        part[row].x = x + local[row].x * scale;
                        part[row].y = y + local[row].y * scale;
                    }
                }
            });

            // The bounds are the largest corner of the parts, which is the same in whatever order.
            for &actor in &self.actors {
                self.world
                    .entity_from_id(actor)
                    .get::<(&Place, &mut Bounds)>(|(place, bounds)| {
                        let (mut x, mut y) = (place.x, place.y);
                        self.fit.set_group(actor).each(|part| {
                            if part.x > x {
                                x = part.x;
                            }
                            if part.y > y {
                                y = part.y;
                            }
                        });
                        bounds.x = x;
                        bounds.y = y;
                    });
            }
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &actor in &self.actors {
                self.world.entity_from_id(actor).get::<&Bounds>(|bounds| {
                    sum += bounds.x + bounds.y * 2.;
                });
            }
            for &part in &self.parts {
                self.world.entity_from_id(part).get::<&Placed>(|place| {
                    sum += place.x * 3. + place.y * 4.;
                });
            }
            vec![sum]
        }

        fn check(&mut self) {
            assert!(self.checksum()[0].is_finite());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
