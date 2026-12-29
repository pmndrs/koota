#![allow(dead_code)]
//! scenarios/neighbors. Variant: `particles`, the frame that `entity.get`, `world.get` and
//! `view.get` each run with a different read.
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
    /// The position and velocity of each particle, in spawn order.
    particles: Vec<([f64; 3], [f64; 3])>,
}

impl Plan {
    fn new(count: usize) -> Self {
        let mut random = harness::Mulberry32(42);
        let churned = harness::churn_order(count * 3, &mut random);
        // Two particles per cell of the smoothing length on average.
        let side = harness::cbrt(count as f64 / 2.);
        let particles = (0..count)
            .map(|_| {
                let position = [
                    random.sample() * side,
                    random.sample() * side,
                    random.sample() * side,
                ];
                let velocity = [
                    random.sample() * 2. - 1.,
                    random.sample() * 2. - 1.,
                    random.sample() * 2. - 1.,
                ];
                (position, velocity)
            })
            .collect();
        Self { churned, particles }
    }
}

/// Particles in cell order, kept outside the world. A bucket's run spans `start[b]` to
/// `start[b + 1]` in `order`. Far apart cells can share a bucket, so every candidate is checked
/// by distance.
struct Grid<E> {
    /// Four buckets per particle, a power of two since the count is one.
    mask: u32,
    start: Vec<u32>,
    next: Vec<u32>,
    order: Vec<E>,
    walked: Vec<E>,
    buckets: Vec<u32>,
    /// The buckets one particle has read, so two cells that share a bucket are read once.
    visited: [u32; 27],
}

impl<E: Copy> Grid<E> {
    fn new(particles: &[E]) -> Self {
        let buckets = particles.len() * 4;
        Self {
            mask: buckets as u32 - 1,
            start: vec![0; buckets + 1],
            next: vec![0; buckets + 1],
            order: particles.to_vec(),
            walked: particles.to_vec(),
            buckets: vec![0; particles.len()],
            visited: [0; 27],
        }
    }

    #[inline(always)]
    fn bucket_of(&self, cell_x: i32, cell_y: i32, cell_z: i32) -> u32 {
        let hash = cell_x.wrapping_mul(73856093)
            ^ cell_y.wrapping_mul(19349663)
            ^ cell_z.wrapping_mul(83492791);
        hash as u32 & self.mask
    }

    /// Starts the grouping of a frame, since positions move between frames.
    fn clear(&mut self) {
        self.start.fill(0);
    }

    /// Counts a particle into its bucket. `index` is its place in the walk of the engine.
    #[inline(always)]
    fn place(&mut self, index: usize, entity: E, [x, y, z]: [f64; 3]) {
        let bucket = self.bucket_of(x.floor() as i32, y.floor() as i32, z.floor() as i32);
        self.buckets[index] = bucket;
        self.walked[index] = entity;
        self.start[bucket as usize] += 1;
    }

    /// Finishes the counting sort. Each bucket's count becomes where its run starts.
    fn sort(&mut self) {
        let mut at = 0;
        for start in &mut self.start {
            let size = *start;
            *start = at;
            at += size;
        }
        self.next.copy_from_slice(&self.start);
        for i in 0..self.walked.len() {
            let next = &mut self.next[self.buckets[i] as usize];
            self.order[*next as usize] = self.walked[i];
            *next += 1;
        }
    }

    /// Hands over every particle in the 27 cells around a position.
    #[inline(always)]
    fn around(&mut self, [x, y, z]: [f64; 3], mut read: impl FnMut(E)) {
        let cell_x = x.floor() as i32;
        let cell_y = y.floor() as i32;
        let cell_z = z.floor() as i32;
        let mut visits = 0;
        for i in -1..=1 {
            for j in -1..=1 {
                for k in -1..=1 {
                    let bucket = self.bucket_of(cell_x + i, cell_y + j, cell_z + k);
                    let mut seen = false;
                    for v in 0..visits {
                        if self.visited[v] == bucket {
                            seen = true;
                        }
                    }
                    if seen {
                        continue;
                    }
                    self.visited[visits] = bucket;
                    visits += 1;

                    for n in self.start[bucket as usize]..self.start[bucket as usize + 1] {
                        read(self.order[n as usize]);
                    }
                }
            }
        }
    }
}

/// The weighted sums a particle gathers over its neighbors. The smoothing length is one.
#[derive(Default)]
struct Sums {
    weight: f64,
    flow_x: f64,
    flow_y: f64,
    flow_z: f64,
    speed2: f64,
    push_x: f64,
    push_y: f64,
    push_z: f64,
}

/// A particle's gas state and acceleration, as `settle` leaves them.
struct Settled {
    density: f64,
    heat: f64,
    x: f64,
    y: f64,
    z: f64,
}

impl Sums {
    /// Weighs a candidate at `other` as seen from `own`. Its velocity is read only if it is
    /// within reach.
    #[inline(always)]
    fn weigh(&mut self, own: [f64; 3], other: [f64; 3], velocity: impl FnOnce() -> [f64; 3]) {
        let dx = other[0] - own[0];
        let dy = other[1] - own[1];
        let dz = other[2] - own[2];
        let r2 = dx * dx + dy * dy + dz * dz;
        if r2 >= 1. {
            return;
        }

        let [vx, vy, vz] = velocity();
        let closeness = 1. - r2;
        let w = closeness * closeness;
        self.weight += w;
        self.flow_x += w * vx;
        self.flow_y += w * vy;
        self.flow_z += w * vz;
        self.speed2 += w * (vx * vx + vy * vy + vz * vz);
        // The particle itself sits at no distance and pushes on nothing.
        if r2 > 0. {
            let r = r2.sqrt();
            let push = (1. - r) / r;
            self.push_x -= dx * push;
            self.push_y -= dy * push;
            self.push_z -= dz * push;
        }
    }

    /// Turns the sums into the particle's gas state and acceleration. Cooling pulls the velocity
    /// toward the mean flow and pressure pushes close particles apart.
    #[inline(always)]
    fn settle(self, [vx, vy, vz]: [f64; 3]) -> Settled {
        let flow_x = self.flow_x / self.weight;
        let flow_y = self.flow_y / self.weight;
        let flow_z = self.flow_z / self.weight;
        let spread2 =
            self.speed2 / self.weight - (flow_x * flow_x + flow_y * flow_y + flow_z * flow_z);
        let cooling = 0.5 * self.weight;
        Settled {
            density: self.weight,
            heat: spread2.max(0.).sqrt(),
            x: (flow_x - vx) * cooling + self.push_x * 0.2,
            y: (flow_y - vy) * cooling + self.push_y * 0.2,
            z: (flow_z - vz) * cooling + self.push_z * 0.2,
        }
    }
}

mod bevy {
    use crate::{Grid, Plan, Sums};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Acceleration {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Gas {
        density: f64,
        heat: f64,
    }

    pub struct Sim {
        world: World,
        grid: Grid<Entity>,
        particles: Vec<Entity>,
        /// The queries of the system: the walk that groups, the read of a particle by entity and
        /// the write of its state. They are borrowed from the world together, as the parameters
        /// of a system are, so a read looks for new archetypes once a frame and not on every call.
        queries: SystemState<(
            Query<'static, 'static, (Entity, &'static Position)>,
            Query<'static, 'static, (&'static Position, &'static Velocity)>,
            Query<'static, 'static, (&'static mut Gas, &'static mut Acceleration)>,
        )>,
        stars: f64,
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
            for &other in &plan.churned[..count * 2] {
                world.despawn(others[other]);
            }
            let particles: Vec<Entity> = plan
                .particles
                .iter()
                .map(|&([x, y, z], [vx, vy, vz])| {
                    world
                        .spawn((
                            Position { x, y, z },
                            Velocity {
                                x: vx,
                                y: vy,
                                z: vz,
                            },
                            Acceleration {
                                x: 0.,
                                y: 0.,
                                z: 0.,
                            },
                            Gas {
                                density: 0.,
                                heat: 0.,
                            },
                        ))
                        .id()
                })
                .collect();
            Self {
                queries: SystemState::new(&mut world),
                grid: Grid::new(&particles),
                particles,
                world,
                stars: 0.,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                grid,
                particles,
                queries,
                stars,
            } = self;
            let (walk, bodies, mut states) = queries.get_mut(world).unwrap();
            grid.clear();
            for (index, (entity, position)) in walk.iter().enumerate() {
                grid.place(index, entity, [position.x, position.y, position.z]);
            }
            grid.sort();

            for p in 0..particles.len() {
                let particle = grid.order[p];
                // One read by entity finds both components, so the velocity is not looked up again.
                let (position, velocity) = bodies.get(particle).unwrap();
                let own = [position.x, position.y, position.z];
                let mut sums = Sums::default();
                grid.around(own, |neighbor| {
                    let (other, velocity) = bodies.get(neighbor).unwrap();
                    sums.weigh(own, [other.x, other.y, other.z], || {
                        [velocity.x, velocity.y, velocity.z]
                    });
                });
                let settled = sums.settle([velocity.x, velocity.y, velocity.z]);
                let (mut gas, mut acceleration) = states.get_mut(particle).unwrap();
                *gas = Gas {
                    density: settled.density,
                    heat: settled.heat,
                };
                *acceleration = Acceleration {
                    x: settled.x,
                    y: settled.y,
                    z: settled.z,
                };
            }

            // Stars form where gas is dense.
            let mut formed = 0.;
            for p in (0..particles.len()).step_by(8) {
                let (gas, _) = states.get(particles[p]).unwrap();
                if gas.density > 3. {
                    formed += 1.;
                }
            }
            *stars = formed;
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sums = vec![self.stars, 0., 0., 0., 0., 0.];
            for (i, &particle) in self.particles.iter().enumerate() {
                let particle = self.world.entity(particle);
                let gas = particle.get::<Gas>().unwrap();
                let acceleration = particle.get::<Acceleration>().unwrap();
                sums[1] += gas.density * (i + 1) as f64;
                sums[2] += gas.heat * (i + 1) as f64;
                sums[3] += acceleration.x * (i + 1) as f64;
                sums[4] += acceleration.y * (i + 1) as f64;
                sums[5] += acceleration.z * (i + 1) as f64;
            }
            sums
        }

        /// Every frame leaves what the first frame of a new world leaves.
        fn check(&mut self) {
            let mut first = Self::new(self.particles.len(), "");
            first.frame();
            assert_eq!(self.checksum(), first.checksum());
        }
    }
}

mod flecs {
    use crate::harness::spawn;
    use crate::{Grid, Plan, Sums};
    use flecs_ecs::prelude::*;

    #[derive(Component, Clone)]
    struct Position {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component, Clone)]
    struct Velocity {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Acceleration {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component, Clone)]
    struct Gas {
        density: f64,
        heat: f64,
    }

    pub struct Sim {
        grid: Grid<Entity>,
        particles: Vec<Entity>,
        walk: Query<&'static Position>,
        stars: f64,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let plan = Plan::new(count);
            let world = World::new();
            let others: Vec<Entity> = plan.churned.iter().map(|_| world.entity().id()).collect();
            for &other in &plan.churned[..count * 2] {
                world.entity_from_id(others[other]).destruct();
            }
            let particles: Vec<Entity> = plan
                .particles
                .iter()
                .map(|&([x, y, z], [vx, vy, vz])| {
                    spawn!(
                        world,
                        Position { x, y, z },
                        Velocity {
                            x: vx,
                            y: vy,
                            z: vz,
                        },
                        Acceleration {
                            x: 0.,
                            y: 0.,
                            z: 0.,
                        },
                        Gas {
                            density: 0.,
                            heat: 0.,
                        }
                    )
                })
                .collect();
            Self {
                walk: world.query().set_cached().build(),
                grid: Grid::new(&particles),
                particles,
                stars: 0.,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                grid,
                particles,
                walk,
                stars,
            } = self;
            grid.clear();
            let mut index = 0;
            walk.each_entity(|entity, position| {
                grid.place(index, entity.id(), [position.x, position.y, position.z]);
                index += 1;
            });
            grid.sort();

            // A read by entity copies the component out, which costs less here than `get` with a
            // closure.
            for p in 0..particles.len() {
                let particle = world.entity_from_id(grid.order[p]);
                let position = particle.cloned::<&Position>();
                let own = [position.x, position.y, position.z];
                let mut sums = Sums::default();
                grid.around(own, |neighbor| {
                    let neighbor = world.entity_from_id(neighbor);
                    let other = neighbor.cloned::<&Position>();
                    sums.weigh(own, [other.x, other.y, other.z], || {
                        let velocity = neighbor.cloned::<&Velocity>();
                        [velocity.x, velocity.y, velocity.z]
                    });
                });
                let velocity = particle.cloned::<&Velocity>();
                let settled = sums.settle([velocity.x, velocity.y, velocity.z]);
                particle.get::<(&mut Gas, &mut Acceleration)>(|(gas, acceleration)| {
                    gas.density = settled.density;
                    gas.heat = settled.heat;
                    acceleration.x = settled.x;
                    acceleration.y = settled.y;
                    acceleration.z = settled.z;
                });
            }

            // Stars form where gas is dense.
            let mut formed = 0.;
            for p in (0..particles.len()).step_by(8) {
                if world.entity_from_id(particles[p]).cloned::<&Gas>().density > 3. {
                    formed += 1.;
                }
            }
            *stars = formed;
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sums = vec![self.stars, 0., 0., 0., 0., 0.];
            for (i, &particle) in self.particles.iter().enumerate() {
                self.world
                    .entity_from_id(particle)
                    .get::<(&Gas, &Acceleration)>(|(gas, acceleration)| {
                        sums[1] += gas.density * (i + 1) as f64;
                        sums[2] += gas.heat * (i + 1) as f64;
                        sums[3] += acceleration.x * (i + 1) as f64;
                        sums[4] += acceleration.y * (i + 1) as f64;
                        sums[5] += acceleration.z * (i + 1) as f64;
                    });
            }
            sums
        }

        /// Every frame leaves what the first frame of a new world leaves.
        fn check(&mut self) {
            let mut first = Self::new(self.particles.len(), "");
            first.frame();
            assert_eq!(self.checksum(), first.checksum());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
