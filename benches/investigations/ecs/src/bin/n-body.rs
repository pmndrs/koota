#![allow(dead_code)]
//! scenarios/n-body. Variant: `bodies`, the frame that both `each` and `tables` run.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 21,
    pinned: |_, _| None,
    decimals: None,
};

/// What a world is built from, the same for every engine.
struct Plan {
    /// The empty entities of the churn in the order it destroys them. The last third survive.
    churned: Vec<usize>,
    /// Where each body sits, in spawn order.
    positions: Vec<(f64, f64)>,
}

impl Plan {
    /// A large run stops at 2,048 bodies, four million pairs a frame.
    fn new(count: usize) -> Self {
        let bodies = count.min(2048);
        let mut random = harness::Mulberry32(42);
        let churned = harness::churn_order(bodies * 3, &mut random);
        let positions = (0..bodies)
            .map(|_| {
                let x = random.sample() * 1000.;
                let y = random.sample() * 1000.;
                (x, y)
            })
            .collect();
        Self { churned, positions }
    }
}

/// The pull of a source on a body. In two dimensions it falls off with distance, so a pair costs
/// one division.
#[inline(always)]
fn pull(x: f64, y: f64, source_x: f64, source_y: f64) -> (f64, f64) {
    let dx = source_x - x;
    let dy = source_y - y;
    let force = 1. / (dx * dx + dy * dy + 1.);
    (dx * force, dy * force)
}

mod bevy {
    use crate::Plan;
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Acceleration {
        x: f64,
        y: f64,
    }

    pub struct Sim {
        world: World,
        bodies: Vec<Entity>,
        /// The queries of the system. The sources are walked inside the walk that writes, so the
        /// two are borrowed from the world together, as the parameters of a system are.
        queries: SystemState<(
            Query<'static, 'static, (&'static Position, &'static mut Acceleration)>,
            Query<'static, 'static, &'static Position>,
        )>,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let plan = Plan::new(count);
            let mut world = World::new();
            let others: Vec<Entity> = plan
                .churned
                .iter()
                .map(|_| world.spawn_empty().id())
                .collect();
            for &other in &plan.churned[..plan.positions.len() * 2] {
                world.despawn(others[other]);
            }
            let bodies = plan
                .positions
                .iter()
                .map(|&(x, y)| {
                    world
                        .spawn((Position { x, y }, Acceleration { x: 0., y: 0. }))
                        .id()
                })
                .collect();
            Self {
                queries: SystemState::new(&mut world),
                world,
                bodies,
            }
        }

        fn frame(&mut self) {
            let (mut bodies, sources) = self.queries.get_mut(&mut self.world).unwrap();
            for (position, mut acceleration) in &mut bodies {
                let mut x = 0.;
                let mut y = 0.;
                // The walk Bevy documents as the faster one where it is measured. A `for` loop
                // over the sources takes a fifth longer here.
                sources.iter().for_each(|source| {
                    let (pull_x, pull_y) = crate::pull(position.x, position.y, source.x, source.y);
                    x += pull_x;
                    y += pull_y;
                });
                *acceleration = Acceleration { x, y };
            }
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut x = 0.;
            let mut y = 0.;
            for (i, &body) in self.bodies.iter().enumerate() {
                let acceleration = self.world.get::<Acceleration>(body).unwrap();
                x += acceleration.x * (i + 1) as f64;
                y += acceleration.y * (i + 1) as f64;
            }
            vec![x, y]
        }

        /// Every frame leaves what the first frame of a new world leaves.
        fn check(&mut self) {
            let mut first = Self::new(self.bodies.len(), "");
            first.frame();
            assert_eq!(self.checksum(), first.checksum());
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::spawn;
    use flecs_ecs::prelude::*;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Acceleration {
        x: f64,
        y: f64,
    }

    pub struct Sim {
        bodies: Vec<Entity>,
        pull: Query<(&'static Position, &'static mut Acceleration)>,
        sources: Query<&'static Position>,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let plan = Plan::new(count);
            let world = World::new();
            let others: Vec<Entity> = plan.churned.iter().map(|_| world.entity().id()).collect();
            for &other in &plan.churned[..plan.positions.len() * 2] {
                world.entity_from_id(others[other]).destruct();
            }
            let bodies = plan
                .positions
                .iter()
                .map(|&(x, y)| spawn!(world, Position { x, y }, Acceleration { x: 0., y: 0. }))
                .collect();
            Self {
                pull: world.query().set_cached().build(),
                sources: world.query().set_cached().build(),
                bodies,
                world,
            }
        }

        fn frame(&mut self) {
            self.pull.each(|(position, acceleration)| {
                let mut x = 0.;
                let mut y = 0.;
                self.sources.each(|source| {
                    let (pull_x, pull_y) = crate::pull(position.x, position.y, source.x, source.y);
                    x += pull_x;
                    y += pull_y;
                });
                acceleration.x = x;
                acceleration.y = y;
            });
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut x = 0.;
            let mut y = 0.;
            for (i, &body) in self.bodies.iter().enumerate() {
                self.world
                    .entity_from_id(body)
                    .get::<&Acceleration>(|acceleration| {
                        x += acceleration.x * (i + 1) as f64;
                        y += acceleration.y * (i + 1) as f64;
                    });
            }
            vec![x, y]
        }

        /// Every frame leaves what the first frame of a new world leaves.
        fn check(&mut self) {
            let mut first = Self::new(self.bodies.len(), "");
            first.frame();
            assert_eq!(self.checksum(), first.checksum());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
