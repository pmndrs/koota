#![allow(dead_code)]
//! scenarios/flock. Variants: `fixed`, `settled`, `scattered`, the groups that hold the neighbors
//! by relation. Both ports hold them by relation too.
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
    /// A relationship of Bevy has one target, so each of the six links of a boid is one of its own.
    #[derive(Component)]
    #[relationship(relationship_target = NeighborTo<N>)]
    struct NeighborOf<const N: usize>(Entity);
    /// The boids that hold a boid as this link. It is gone while no boid does, so it is kept in a
    /// sparse set.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    #[relationship_target(relationship = NeighborOf<N>)]
    struct NeighborTo<const N: usize>(Vec<Entity>);

    /// The links of a boid that has at least one.
    type Links = AnyOf<(
        &'static NeighborOf<0>,
        &'static NeighborOf<1>,
        &'static NeighborOf<2>,
        &'static NeighborOf<3>,
        &'static NeighborOf<4>,
        &'static NeighborOf<5>,
    )>;

    /// Lists the targets of a boid by link.
    macro_rules! targets {
        ($links:expr) => {{
            let (a, b, c, d, e, f) = $links;
            [
                a.map(|link| link.0),
                b.map(|link| link.0),
                c.map(|link| link.0),
                d.map(|link| link.0),
                e.map(|link| link.0),
                f.map(|link| link.0),
            ]
        }};
    }

    /// Points a link of a boid at a target or takes it away.
    fn relink(world: &mut World, boid: Entity, link: usize, target: Option<Entity>) {
        fn set<const N: usize>(mut boid: EntityWorldMut, target: Option<Entity>) {
            match target {
                Some(target) => boid.insert(NeighborOf::<N>(target)),
                None => boid.remove::<NeighborOf<N>>(),
            };
        }
        let boid = world.entity_mut(boid);
        match link {
            0 => set::<0>(boid, target),
            1 => set::<1>(boid, target),
            2 => set::<2>(boid, target),
            3 => set::<3>(boid, target),
            4 => set::<4>(boid, target),
            _ => set::<5>(boid, target),
        }
    }

    /// The queries a steering system takes: the boids to steer and the trait read from neighbors.
    type Steer<T> = SystemState<(
        Query<'static, 'static, (&'static mut Acceleration, &'static T, Links)>,
        Query<'static, 'static, &'static T>,
    )>;

    pub struct Sim {
        world: World,
        boids: Vec<Entity>,
        search: Search<Entity>,
        links: QueryState<Links>,
        /// The links that change this frame.
        changes: Vec<(Entity, usize, Option<Entity>)>,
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
                for (link, &target) in search.found[i].iter().enumerate() {
                    relink(&mut world, boid, link, Some(target));
                }
            }
            Self {
                links: world.query(),
                changes: Vec::new(),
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
                changes,
                by_position,
                by_velocity,
                moving,
            } = self;

            // Relink. The link of a neighbor that left takes a new one.
            search.step(boids);
            let links = links.query(world);
            for (i, &boid) in boids.iter().enumerate() {
                let next = &search.found[i];
                let previous = targets!(links.get(boid).unwrap());
                let mut added = next
                    .iter()
                    .filter(|&&target| !previous.contains(&Some(target)));
                for (link, target) in previous.iter().enumerate() {
                    if target.is_some_and(|target| next.contains(&target)) {
                        continue;
                    }
                    let target = added.next().copied();
                    if target.is_some() || previous[link].is_some() {
                        changes.push((boid, link, target));
                    }
                }
            }
            for (boid, link, target) in changes.drain(..) {
                relink(world, boid, link, target);
            }

            // Steer. One borrow covers both fields of a write, so it is recorded once and not
            // once per field.
            let (mut steered, positions) = by_position.get_mut(world).unwrap();
            steered
                .iter_mut()
                .for_each(|(mut acceleration, position, links)| {
                    let acceleration = &mut *acceleration;
                    let neighbors = targets!(links);
                    let mut x = 0.;
                    let mut y = 0.;
                    let mut count = 0.;
                    for other in positions.iter_many(neighbors.iter().flatten()) {
                        let other = other.unwrap();
                        x += other.x;
                        y += other.y;
                        count += 1.;
                    }
                    acceleration.x = (x / count - position.x) * 0.01;
                    acceleration.y = (y / count - position.y) * 0.01;
                });
            steered
                .iter_mut()
                .for_each(|(mut acceleration, position, links)| {
                    let acceleration = &mut *acceleration;
                    let neighbors = targets!(links);
                    for other in positions.iter_many(neighbors.iter().flatten()) {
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
                .for_each(|(mut acceleration, velocity, links)| {
                    let acceleration = &mut *acceleration;
                    let neighbors = targets!(links);
                    let mut x = 0.;
                    let mut y = 0.;
                    let mut count = 0.;
                    for other in velocities.iter_many(neighbors.iter().flatten()) {
                        let other = other.unwrap();
                        x += other.x;
                        y += other.y;
                        count += 1.;
                    }
                    acceleration.x += (x / count - velocity.x) * 0.05;
                    acceleration.y += (y / count - velocity.y) * 0.05;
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
                let mut linked: Vec<Entity> = targets!(self.links.get(&self.world, boid).unwrap())
                    .into_iter()
                    .flatten()
                    .collect();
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
    /// No two boids have the same six targets, so in the tables every boid would have one of its own.
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct NeighborOf;

    /// The targets of a boid in the order Flecs keeps them.
    fn neighbors_of(boid: EntityView<'_>) -> impl Iterator<Item = EntityView<'_>> {
        (0..).map_while(move |n| boid.target(NeighborOf::id(), n))
    }

    pub struct Sim {
        boids: Vec<Entity>,
        search: Search<Entity>,
        by_position: Query<(&'static mut Acceleration, &'static Position)>,
        by_velocity: Query<(&'static mut Acceleration, &'static Velocity)>,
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
                let boid = world.entity_from_id(boid);
                for target in search.found[i] {
                    boid.add((NeighborOf::id(), target));
                }
            }
            Self {
                // Every boid has links. A term for them would match a boid once for each.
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

            // Relink. The changes of a boid wait until its targets are read.
            search.step(boids);
            let mut previous = Vec::with_capacity(6);
            for (i, &boid) in boids.iter().enumerate() {
                let boid = world.entity_from_id(boid);
                let next = &search.found[i];
                previous.clear();
                previous.extend(neighbors_of(boid).map(|target| target.id()));
                for &target in &previous {
                    if !next.contains(&target) {
                        boid.remove((NeighborOf::id(), target));
                    }
                }
                for &target in next {
                    if !previous.contains(&target) {
                        boid.add((NeighborOf::id(), target));
                    }
                }
            }

            // Steer. A neighbor's component is copied out, which costs less than borrowing it
            // in a closure.
            by_position.each_entity(|boid, (acceleration, position)| {
                let mut x = 0.;
                let mut y = 0.;
                let mut count = 0.;
                for neighbor in neighbors_of(boid) {
                    let other = neighbor.cloned::<&Position>();
                    x += other.x;
                    y += other.y;
                    count += 1.;
                }
                acceleration.x = (x / count - position.x) * 0.01;
                acceleration.y = (y / count - position.y) * 0.01;
            });
            by_position.each_entity(|boid, (acceleration, position)| {
                for neighbor in neighbors_of(boid) {
                    let other = neighbor.cloned::<&Position>();
                    let x = position.x - other.x;
                    let y = position.y - other.y;
                    let push = 0.01 / (1. + x * x + y * y);
                    acceleration.x += x * push;
                    acceleration.y += y * push;
                }
            });
            by_velocity.each_entity(|boid, (acceleration, velocity)| {
                let mut x = 0.;
                let mut y = 0.;
                let mut count = 0.;
                for neighbor in neighbors_of(boid) {
                    let other = neighbor.cloned::<&Velocity>();
                    x += other.x;
                    y += other.y;
                    count += 1.;
                }
                acceleration.x += (x / count - velocity.x) * 0.05;
                acceleration.y += (y / count - velocity.y) * 0.05;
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
                let mut linked: Vec<Entity> = neighbors_of(self.world.entity_from_id(boid))
                    .map(|target| target.id())
                    .collect();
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
