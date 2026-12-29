//! scenarios/movement. Variants: `one kind`, `12 kinds`, `1 in 16 moves`.
#![allow(dead_code)]
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |variant, count| {
        Some(match (variant, count) {
            ("1 in 16 moves", 512) => 150153.51047169397,
            ("1 in 16 moves", _) => 153108288.64376745,
            (_, 512) => 414293.99783409096,
            _ => 435760068.8694624,
        })
    },
    decimals: None,
};

fn step_of(variant: &str) -> usize {
    if variant == "1 in 16 moves" { 16 } else { 1 }
}

mod bevy {
    use crate::harness::{kind_of, kinds_in, with_kind};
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
    struct Transform {
        x: f64,
        y: f64,
        scale: f64,
    }

    pub struct Sim {
        world: World,
        entities: Vec<Entity>,
        accelerate: QueryState<(&'static Position, &'static mut Velocity)>,
        advance: QueryState<(&'static mut Position, &'static Velocity)>,
        sync: QueryState<(&'static Position, &'static mut Transform), With<Velocity>>,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let step = crate::step_of(variant);
            let mut world = World::new();
            let entities = (0..count)
                .map(|i| {
                    let position = Position {
                        x: i as f64 + 0.5,
                        y: 0.25,
                    };
                    let transform = Transform {
                        x: 0.5,
                        y: 0.5,
                        scale: 1.5,
                    };
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        let base = (position, transform, shape, material);
                        if i % step == 0 {
                            world.spawn((base, Velocity { x: 0.5, y: 0.5 })).id()
                        } else {
                            world.spawn(base).id()
                        }
                    })
                })
                .collect();
            Self {
                accelerate: world.query(),
                advance: world.query(),
                sync: world.query_filtered(),
                entities,
                world,
            }
        }

        fn frame(&mut self) {
            // One borrow for both fields, so a write is recorded once and not once per field.
            self.accelerate
                .iter_mut(&mut self.world)
                .for_each(|(position, mut velocity)| {
                    let velocity = &mut *velocity;
                    velocity.x -= position.x * 0.0625;
                    velocity.y -= position.y * 0.0625;
                });
            self.advance
                .iter_mut(&mut self.world)
                .for_each(|(mut position, velocity)| {
                    let position = &mut *position;
                    position.x += velocity.x;
                    position.y += velocity.y;
                });
            self.sync
                .iter_mut(&mut self.world)
                .for_each(|(position, mut transform)| {
                    let transform = &mut *transform;
                    transform.x = position.x * transform.scale;
                    transform.y = position.y * transform.scale;
                });
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &entity in &self.entities {
                let e = self.world.entity(entity);
                let position = e.get::<Position>().unwrap();
                let transform = e.get::<Transform>().unwrap();
                sum += position.x + position.y * 2. + transform.x * 3. + transform.y * 4.;
            }
            vec![sum]
        }
    }
}

mod flecs {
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
    struct Transform {
        x: f64,
        y: f64,
        scale: f64,
    }

    pub struct Sim {
        entities: Vec<Entity>,
        accelerate: Query<(&'static Position, &'static mut Velocity)>,
        advance: Query<(&'static mut Position, &'static Velocity)>,
        sync: Query<(&'static Position, &'static mut Transform)>,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let step = crate::step_of(variant);
            let world = World::new();
            let entities = (0..count)
                .map(|i| {
                    let position = Position {
                        x: i as f64 + 0.5,
                        y: 0.25,
                    };
                    let transform = Transform {
                        x: 0.5,
                        y: 0.5,
                        scale: 1.5,
                    };
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        if i % step == 0 {
                            let velocity = Velocity { x: 0.5, y: 0.5 };
                            spawn!(world, position, transform, shape, material, velocity)
                        } else {
                            spawn!(world, position, transform, shape, material)
                        }
                    })
                })
                .collect();
            Self {
                accelerate: world.query().set_cached().build(),
                advance: world.query().set_cached().build(),
                sync: world.query().with(Velocity::id()).set_cached().build(),
                entities,
                world,
            }
        }

        fn frame(&mut self) {
            self.accelerate.each(|(position, velocity)| {
                velocity.x -= position.x * 0.0625;
                velocity.y -= position.y * 0.0625;
            });
            self.advance.each(|(position, velocity)| {
                position.x += velocity.x;
                position.y += velocity.y;
            });
            self.sync.each(|(position, transform)| {
                transform.x = position.x * transform.scale;
                transform.y = position.y * transform.scale;
            });
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &entity in &self.entities {
                self.world
                    .entity_from_id(entity)
                    .get::<(&Position, &Transform)>(|(position, transform)| {
                        sum += position.x + position.y * 2. + transform.x * 3. + transform.y * 4.;
                    });
            }
            vec![sum]
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
