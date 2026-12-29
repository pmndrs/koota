#![allow(dead_code)]
//! scenarios/flock. Variants: `fixed`, `settled`, `scattered`, the groups that hold the neighbors
//! by relation. Koota keeps the targets of a relation as one list per boid, and the frame never
//! lists the boids that point at a target. Both ports hold the same list in a component, in the
//! order Koota keeps it.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |variant, count| {
        Some(match (variant, count) {
            ("fixed", 512) => 16118.4000,
            ("fixed", _) => 8642557.6000,
            ("settled", 512) => 16069.0039,
            ("settled", _) => 8640558.9386,
            (_, 512) => 16109.3245,
            _ => 8641970.4875,
        })
    },
    // The scenario file pins the sum as a string with four decimals.
    decimals: Some(4),
};

/// Stands for the search over space, which no engine owns: the six neighbors each boid should
/// have now.
struct Search<E> {
    swaps: usize,
    frames: usize,
    reach: Vec<usize>,
    found: Vec<[E; 6]>,
}

impl<E: Copy> Search<E> {
    fn new(boids: &[E], variant: &str) -> Self {
        let count = boids.len();
        Self {
            swaps: match variant {
                "fixed" => 0,
                "settled" => count / 128,
                _ => count / 32,
            },
            frames: 0,
            reach: vec![4; count],
            // The nearest boids by index, as a search over space would find them.
            found: (0..count)
                .map(|i| {
                    [1, 2, 3, -1, -2, -3]
                        .map(|step| boids[harness::wrap(i as isize + step, count - 1)])
                })
                .collect(),
        }
    }

    /// A few boids lose their oldest neighbor and find another.
    fn step(&mut self, boids: &[E]) {
        let mask = boids.len() - 1;
        for i in 0..self.swaps {
            let index = ((self.frames * self.swaps + i) * 2731) & mask;
            let found = &mut self.found[index];
            found.rotate_left(1);
            found[5] = boids[(index + self.reach[index]) & mask];
            // Stays clear of the 6 neighbors the boid has now.
            self.reach[index] = if self.reach[index] == 40 {
                4
            } else {
                self.reach[index] + 1
            };
        }
        self.frames = (self.frames + 1) & mask;
    }
}

mod bevy {
    use crate::Search;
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
    struct Acceleration {
        x: f64,
        y: f64,
    }
    /// Bevy has no relation with several targets, so a boid holds its neighbors as a list.
    #[derive(Component)]
    struct Neighbors(Vec<Entity>);

    /// The queries a steering system takes: the boids to steer and the trait read from neighbors.
    type Steer<T> = SystemState<(
        Query<'static, 'static, (&'static mut Acceleration, &'static T, &'static Neighbors)>,
        Query<'static, 'static, &'static T>,
    )>;

    pub struct Sim {
        world: World,
        boids: Vec<Entity>,
        search: Search<Entity>,
        links: QueryState<&'static mut Neighbors>,
        by_position: Steer<Position>,
        by_velocity: Steer<Velocity>,
        moving: QueryState<(
            &'static mut Position,
            &'static mut Velocity,
            &'static Acceleration,
        )>,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let mut world = World::new();
            let boids: Vec<Entity> = (0..count)
                .map(|i| {
                    world
                        .spawn((
                            Position {
                                x: (i % 32) as f64 + 0.5,
                                y: (i / 32) as f64 + 0.25,
                            },
                            Velocity {
                                x: ((i * 7) % 5) as f64 * 0.25 - 0.5,
                                y: ((i * 3) % 5) as f64 * 0.25 - 0.5,
                            },
                            Acceleration { x: 0., y: 0. },
                        ))
                        .id()
                })
                .collect();
            let search = Search::new(&boids, variant);
            for (i, &boid) in boids.iter().enumerate() {
                world
                    .entity_mut(boid)
                    .insert(Neighbors(search.found[i].to_vec()));
            }
            Self {
                links: world.query(),
                by_position: SystemState::new(&mut world),
                by_velocity: SystemState::new(&mut world),
                moving: world.query(),
                world,
                boids,
                search,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                boids,
                search,
                links,
                by_position,
                by_velocity,
                moving,
            } = self;

            // Relink. A neighbor that left gives its place to the last one and a new one goes to
            // the end, the order Koota keeps the targets of a relation in. A boid that keeps its
            // neighbors is only read.
            search.step(boids);
            let mut links = links.query_mut(&mut *world);
            for (i, &boid) in boids.iter().enumerate() {
                let next = &search.found[i];
                let mut neighbors = links.get_mut(boid).unwrap();
                let mut n = 0;
                while n < neighbors.0.len() {
                    if next.contains(&neighbors.0[n]) {
                        n += 1;
                    } else {
                        neighbors.0.swap_remove(n);
                    }
                }
                for target in next {
                    if !neighbors.0.contains(target) {
                        neighbors.0.push(*target);
                    }
                }
            }

            // Steer. One borrow covers both fields of a write, so it is recorded once and not
            // once per field.
            let (mut steered, positions) = by_position.get_mut(world).unwrap();
            steered
                .iter_mut()
                .for_each(|(mut acceleration, position, neighbors)| {
                    let acceleration = &mut *acceleration;
                    let mut x = 0.;
                    let mut y = 0.;
                    for other in positions.iter_many(&neighbors.0) {
                        let other = other.unwrap();
                        x += other.x;
                        y += other.y;
                    }
                    acceleration.x = (x / neighbors.0.len() as f64 - position.x) * 0.01;
                    acceleration.y = (y / neighbors.0.len() as f64 - position.y) * 0.01;
                });
            steered
                .iter_mut()
                .for_each(|(mut acceleration, position, neighbors)| {
                    let acceleration = &mut *acceleration;
                    for other in positions.iter_many(&neighbors.0) {
                        let other = other.unwrap();
                        let x = position.x - other.x;
                        let y = position.y - other.y;
                        let push = 0.01 / (1. + x * x + y * y);
                        acceleration.x += x * push;
                        acceleration.y += y * push;
                    }
                });
            let (mut steered, velocities) = by_velocity.get_mut(world).unwrap();
            steered
                .iter_mut()
                .for_each(|(mut acceleration, velocity, neighbors)| {
                    let acceleration = &mut *acceleration;
                    let mut x = 0.;
                    let mut y = 0.;
                    for other in velocities.iter_many(&neighbors.0) {
                        let other = other.unwrap();
                        x += other.x;
                        y += other.y;
                    }
                    acceleration.x += (x / neighbors.0.len() as f64 - velocity.x) * 0.05;
                    acceleration.y += (y / neighbors.0.len() as f64 - velocity.y) * 0.05;
                });

            // Move.
            moving
                .iter_mut(world)
                .for_each(|(mut position, mut velocity, acceleration)| {
                    let position = &mut *position;
                    let velocity = &mut *velocity;
                    velocity.x += acceleration.x;
                    velocity.y += acceleration.y;
                    position.x += velocity.x * 0.1;
                    position.y += velocity.y * 0.1;
                });
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &boid in &self.boids {
                let position = self.world.get::<Position>(boid).unwrap();
                sum += position.x + position.y * 2.;
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &boid) in self.boids.iter().enumerate() {
                let mut linked = self.world.get::<Neighbors>(boid).unwrap().0.clone();
                let mut found = self.search.found[i];
                assert_eq!(linked.len(), found.len());
                linked.sort();
                found.sort();
                assert_eq!(linked, found);
            }
            assert!(self.checksum()[0].is_finite());
        }
    }
}

mod flecs {
    use crate::Search;
    use crate::harness::spawn;
    use flecs_ecs::prelude::*;

    #[derive(Component, Clone)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component, Clone)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Acceleration {
        x: f64,
        y: f64,
    }
    /// A list, so all boids share one table. Pairs would put every boid in a table of its own, since
    /// no two have the same six targets. Marked `DontFragment` they would stay out of the tables,
    /// and every read of a neighbor would first look up its pair.
    #[derive(Component)]
    struct Neighbors(Vec<Entity>);

    pub struct Sim {
        boids: Vec<Entity>,
        search: Search<Entity>,
        by_position: Query<(
            &'static mut Acceleration,
            &'static Position,
            &'static Neighbors,
        )>,
        by_velocity: Query<(
            &'static mut Acceleration,
            &'static Velocity,
            &'static Neighbors,
        )>,
        moving: Query<(
            &'static mut Position,
            &'static mut Velocity,
            &'static Acceleration,
        )>,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let world = World::new();
            let boids: Vec<Entity> = (0..count)
                .map(|i| {
                    spawn!(
                        world,
                        Position {
                            x: (i % 32) as f64 + 0.5,
                            y: (i / 32) as f64 + 0.25,
                        },
                        Velocity {
                            x: ((i * 7) % 5) as f64 * 0.25 - 0.5,
                            y: ((i * 3) % 5) as f64 * 0.25 - 0.5,
                        },
                        Acceleration { x: 0., y: 0. }
                    )
                })
                .collect();
            let search = Search::new(&boids, variant);
            for (i, &boid) in boids.iter().enumerate() {
                world
                    .entity_from_id(boid)
                    .set(Neighbors(search.found[i].to_vec()));
            }
            Self {
                by_position: world.query().set_cached().build(),
                by_velocity: world.query().set_cached().build(),
                moving: world.query().set_cached().build(),
                boids,
                search,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                boids,
                search,
                by_position,
                by_velocity,
                moving,
            } = self;

            // Relink. A neighbor that left gives its place to the last one and a new one goes to
            // the end, the order Koota keeps the targets of a relation in.
            search.step(boids);
            for (i, &boid) in boids.iter().enumerate() {
                let next = &search.found[i];
                world
                    .entity_from_id(boid)
                    .get::<&mut Neighbors>(|neighbors| {
                        let mut n = 0;
                        while n < neighbors.0.len() {
                            if next.contains(&neighbors.0[n]) {
                                n += 1;
                            } else {
                                neighbors.0.swap_remove(n);
                            }
                        }
                        for target in next {
                            if !neighbors.0.contains(target) {
                                neighbors.0.push(*target);
                            }
                        }
                    });
            }

            // Steer. A neighbor's component is copied out, which costs less than borrowing it
            // in a closure.
            by_position.each(|(acceleration, position, neighbors)| {
                let mut x = 0.;
                let mut y = 0.;
                for &neighbor in &neighbors.0 {
                    let other = world.entity_from_id(neighbor).cloned::<&Position>();
                    x += other.x;
                    y += other.y;
                }
                acceleration.x = (x / neighbors.0.len() as f64 - position.x) * 0.01;
                acceleration.y = (y / neighbors.0.len() as f64 - position.y) * 0.01;
            });
            by_position.each(|(acceleration, position, neighbors)| {
                for &neighbor in &neighbors.0 {
                    let other = world.entity_from_id(neighbor).cloned::<&Position>();
                    let x = position.x - other.x;
                    let y = position.y - other.y;
                    let push = 0.01 / (1. + x * x + y * y);
                    acceleration.x += x * push;
                    acceleration.y += y * push;
                }
            });
            by_velocity.each(|(acceleration, velocity, neighbors)| {
                let mut x = 0.;
                let mut y = 0.;
                for &neighbor in &neighbors.0 {
                    let other = world.entity_from_id(neighbor).cloned::<&Velocity>();
                    x += other.x;
                    y += other.y;
                }
                acceleration.x += (x / neighbors.0.len() as f64 - velocity.x) * 0.05;
                acceleration.y += (y / neighbors.0.len() as f64 - velocity.y) * 0.05;
            });

            // Move.
            moving.each(|(position, velocity, acceleration)| {
                velocity.x += acceleration.x;
                velocity.y += acceleration.y;
                position.x += velocity.x * 0.1;
                position.y += velocity.y * 0.1;
            });
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &boid in &self.boids {
                self.world
                    .entity_from_id(boid)
                    .get::<&Position>(|position| {
                        sum += position.x + position.y * 2.;
                    });
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &boid) in self.boids.iter().enumerate() {
                let mut linked = self
                    .world
                    .entity_from_id(boid)
                    .get::<&Neighbors>(|neighbors| neighbors.0.clone());
                let mut found = self.search.found[i];
                assert_eq!(linked.len(), found.len());
                linked.sort();
                found.sort();
                assert_eq!(linked, found);
            }
            assert!(self.checksum()[0].is_finite());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
