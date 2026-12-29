#![allow(dead_code)]
//! scenarios/sandbox. Variant: `frame`.
#[path = "../harness.rs"]
mod harness;

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| {
        Some(if count == 512 {
            1570.998230674122
        } else {
            759922.9516583545
        })
    },
    decimals: None,
};

#[derive(Clone, Copy)]
struct Vec3 {
    x: f64,
    y: f64,
    z: f64,
}

/// What a block is made of, a string in the scenario.
#[derive(Clone, Copy, PartialEq)]
enum Material {
    Dirt,
    Leaves,
}

/// What an item is, a string in the scenario.
#[derive(Clone, Copy, PartialEq)]
enum Tool {
    Hammer,
    Block,
    Torch,
}

/// The states of the locomotion machine. A character holds the tag of exactly one of them.
#[derive(Clone, Copy, PartialEq)]
enum Gait {
    Idle,
    Walking,
    Airborne,
    Riding,
}

/// The cell of the grid a point falls in. A point past the edge of a row lands in the next row.
fn cell_of(x: f64, z: f64) -> i64 {
    (harness::round(z) * 32. + harness::round(x)) as i64
}

/// Hashes a cell with one multiply, so the grid costs both engines the same and no more than
/// it costs the scenario.
#[derive(Default)]
struct CellHasher(u64);

impl Hasher for CellHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.write_i64((self.0 ^ byte as u64) as i64);
        }
    }

    fn write_i64(&mut self, cell: i64) {
        self.0 = (cell as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
}

/// Cell to block, which the scenario keeps in a map beside its world.
type Cells<E> = HashMap<i64, E, BuildHasherDefault<CellHasher>>;

/// The side of the frame that no engine owns: the clock every cycle hangs off and what each
/// cycle picks.
struct Plan {
    count: usize,
    blocks: usize,
    depth: usize,
    pigs: usize,
    players: usize,
    frames: usize,
    replaced: usize,
}

impl Plan {
    fn new(count: usize) -> Self {
        // What is left after a player, its camera and its three items, the pigs and the ground
        let blocks = count - count / 128 * 5 - count / 16 - 1;
        Self {
            count,
            blocks,
            depth: blocks.div_ceil(32),
            pigs: count / 16,
            players: count / 128,
            frames: 0,
            replaced: 0,
        }
    }

    /// Where a pig starts, as x and z.
    fn sty(&self, pig: usize) -> (f64, f64) {
        ((pig * 5 % 32) as f64, (pig * 3 % self.depth) as f64)
    }

    /// Where a player starts, as x and z.
    fn camp(&self, player: usize) -> (f64, f64) {
        ((player * 9 % 32) as f64, (player * 2 % self.depth) as f64)
    }

    /// The slots whose block the terrain regenerates this frame.
    fn regenerate(&mut self, mut replace: impl FnMut(usize)) {
        for _ in 0..self.count / 128 {
            // Coprime with every block count, so the sweep visits all of them
            replace(self.replaced * 7919 % self.blocks);
            self.replaced = (self.replaced + 1) % self.blocks;
        }
    }

    /// Whether a player swings at its block this frame.
    fn swings(&self, player: usize) -> bool {
        (self.frames + player) % 8 == 0
    }

    /// A slot that holds a solid block, for a player with nothing to mine.
    fn lode(&self, player: usize) -> usize {
        (self.frames * 3 + player * 17) % (self.blocks >> 2) * 4
    }

    /// The player that switches the item it holds this frame, and the item it switches to.
    fn equip(&self) -> (usize, Tool) {
        let tool = [Tool::Hammer, Tool::Block, Tool::Torch][self.frames / self.players % 3];
        (self.frames & (self.players - 1), tool)
    }

    /// The player that mounts or leaves a pig this frame, and the pig it would mount.
    fn ride(&self) -> Option<(usize, usize)> {
        if self.frames % 16 != 0 {
            return None;
        }
        let player = self.frames / 16 % self.players;
        Some((player, (self.frames / 16 + player) % self.pigs))
    }

    /// Shared by the cycles of every system, so a long run repeats the same work.
    fn advance(&mut self) {
        self.frames = (self.frames + 1) % 49_152;
    }
}

mod bevy {
    use crate::{Cells, Gait, Material, Plan, Tool, Vec3, cell_of, harness};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;
    use std::sync::{Arc, Mutex};

    /// The clock of the app, which lives on the world.
    #[derive(Resource)]
    struct Time {
        delta: f64,
    }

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
    struct Rotation {
        x: f64,
        y: f64,
        z: f64,
        w: f64,
    }
    #[derive(Component)]
    struct BoxCollider {
        size: Vec3,
    }
    #[derive(Component)]
    struct PlaneCollider {
        normal: Vec3,
    }
    #[derive(Component)]
    struct IsGrounded;

    #[derive(Component)]
    struct Block;
    #[derive(Component)]
    struct Terrain;
    #[derive(Component)]
    struct BlockKind {
        kind: Material,
    }
    #[derive(Component)]
    struct BlockDamage {
        hits: f64,
        hits_to_break: f64,
    }
    // Reveals, held items and mined blocks come and go, so they use the storage Bevy has for
    // components that are added and removed often.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Reveal {
        delay: f64,
        elapsed: f64,
        duration: f64,
    }

    #[derive(Component)]
    struct Player;
    #[derive(Component)]
    struct Pig;
    #[derive(Component)]
    struct Rideable {
        seat: Vec3,
    }
    #[derive(Component)]
    struct Wander {
        heading_x: f64,
        heading_y: f64,
        timer: f64,
        blocked: f64,
        min_rest: f64,
        max_rest: f64,
        min_walk: f64,
        max_walk: f64,
        speed: f64,
    }
    #[derive(Component)]
    struct CharacterController {
        max_speed: f64,
        acceleration: f64,
        friction: f64,
        gravity: f64,
        jump_speed: f64,
        turn_speed: f64,
    }
    #[derive(Component)]
    struct Input {
        x: f64,
        y: f64,
        jump: bool,
        mount: bool,
    }

    /// The machine. A character with it holds the tag of exactly one state.
    #[derive(Component)]
    struct Locomotion;
    #[derive(Component)]
    struct IsIdle;
    #[derive(Component)]
    struct IsWalking;
    #[derive(Component)]
    struct IsAirborne;
    #[derive(Component)]
    struct IsRiding;

    #[derive(Component)]
    struct Item {
        kind: Tool,
    }
    #[derive(Component)]
    struct Camera;
    #[derive(Component)]
    struct IsFirstPerson;

    // Each keeps a list on the target. The frame lists the items of a player, the rider of a pig
    // and the camera of a character, and a player stops mining a block that is gone.
    #[derive(Component)]
    #[relationship(relationship_target = Carries)]
    struct CarriedBy(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = CarriedBy)]
    struct Carries(Vec<Entity>);

    #[derive(Component)]
    #[component(storage = "SparseSet")]
    #[relationship(relationship_target = Holds)]
    struct HeldBy(Entity);
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    #[relationship_target(relationship = HeldBy)]
    struct Holds(Vec<Entity>);

    #[derive(Component)]
    #[component(storage = "SparseSet")]
    #[relationship(relationship_target = Miners)]
    struct Mining(Entity);
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    #[relationship_target(relationship = Mining)]
    struct Miners(Vec<Entity>);

    #[derive(Component)]
    #[relationship(relationship_target = Riders)]
    struct Rides(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = Rides)]
    struct Riders(Vec<Entity>);

    #[derive(Component)]
    #[relationship(relationship_target = Followers)]
    struct Follows(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = Follows)]
    struct Followers(Vec<Entity>);

    /// The grid lives outside the world, and the observers that keep it hold a handle to it.
    type Grid = Arc<Mutex<Cells<Entity>>>;

    type Steering = SystemState<(
        Query<'static, 'static, (&'static Rides, &'static Input)>,
        Query<'static, 'static, &'static mut Input, Without<Rides>>,
    )>;
    type Characters = SystemState<(
        Query<
            'static,
            'static,
            (
                Entity,
                &'static CharacterController,
                &'static Input,
                &'static mut Rotation,
                &'static mut Velocity,
                Has<IsGrounded>,
                Option<&'static Followers>,
            ),
        >,
        Query<'static, 'static, (), (With<Camera>, With<IsFirstPerson>)>,
    )>;
    type Bodies = SystemState<(
        Query<
            'static,
            'static,
            (
                Entity,
                &'static mut Position,
                &'static mut Velocity,
                &'static BoxCollider,
            ),
        >,
        Query<'static, 'static, (&'static PlaneCollider, &'static Position), Without<Velocity>>,
        Query<'static, 'static, (&'static BoxCollider, &'static Position), Without<Velocity>>,
    )>;
    type Seated = SystemState<(
        Query<'static, 'static, (&'static Rides, &'static mut Position, &'static mut Rotation)>,
        Query<
            'static,
            'static,
            (&'static Position, &'static Rideable, &'static Rotation),
            Without<Rides>,
        >,
    )>;
    type Cameras = SystemState<(
        Query<'static, 'static, (&'static Follows, &'static mut Position), With<Camera>>,
        Query<'static, 'static, &'static Position, Without<Camera>>,
    )>;

    pub struct Sim {
        world: World,
        plan: Plan,
        grid: Grid,
        blocks: Vec<Entity>,
        pigs: Vec<Entity>,
        players: Vec<Entity>,
        reveals: QueryState<(Entity, &'static mut Reveal)>,
        mined: QueryState<&'static Mining>,
        damages: QueryState<&'static mut BlockDamage>,
        positions: QueryState<&'static Position>,
        held: QueryState<&'static Holds>,
        carried: QueryState<&'static Carries>,
        items: QueryState<(Entity, &'static Item)>,
        steered: QueryState<&'static mut Input, With<Player>>,
        wanderers: QueryState<(
            &'static mut Wander,
            &'static mut Input,
            Option<&'static Riders>,
        )>,
        steering: Steering,
        characters: Characters,
        moving: QueryState<(&'static mut Position, &'static Velocity)>,
        mounted: QueryState<&'static Rides>,
        bodies: Bodies,
        gaits: QueryState<
            (
                Entity,
                &'static Velocity,
                Has<IsGrounded>,
                Has<IsIdle>,
                Has<IsWalking>,
                Has<IsAirborne>,
            ),
            (With<Locomotion>, Without<IsRiding>),
        >,
        seated: Seated,
        cameras: Cameras,
        pending: Vec<Entity>,
        landings: Vec<(Entity, bool)>,
        transitions: Vec<(Entity, Gait)>,
    }

    fn spawn_block(world: &mut World, slot: usize) -> Entity {
        let at = Position {
            x: (slot % 32) as f64,
            y: 0.5,
            z: (slot / 32) as f64,
        };
        // Leaves are neither solid nor mined
        if slot % 4 == 3 {
            return world
                .spawn((
                    Block,
                    Terrain,
                    BlockKind {
                        kind: Material::Leaves,
                    },
                    at,
                ))
                .id();
        }
        world
            .spawn((
                Block,
                Terrain,
                BlockKind {
                    kind: Material::Dirt,
                },
                at,
                BoxCollider {
                    size: Vec3 {
                        x: 1.,
                        y: 1.,
                        z: 1.,
                    },
                },
                BlockDamage {
                    hits: 0.,
                    hits_to_break: 3.,
                },
            ))
            .id()
    }

    fn replace_block(world: &mut World, blocks: &mut [Entity], slot: usize) {
        world.despawn(blocks[slot]);
        blocks[slot] = spawn_block(world, slot);
        world.entity_mut(blocks[slot]).insert(Reveal {
            delay: 0.,
            elapsed: 0.,
            duration: 24.,
        });
    }

    /// Leaves the state the character is in and enters another.
    fn enter(world: &mut World, character: Entity, gait: Gait) {
        let mut character = world.entity_mut(character);
        character.remove::<(IsIdle, IsWalking, IsAirborne, IsRiding)>();
        match gait {
            Gait::Idle => character.insert(IsIdle),
            Gait::Walking => character.insert(IsWalking),
            Gait::Airborne => character.insert(IsAirborne),
            Gait::Riding => character.insert(IsRiding),
        };
    }

    impl Sim {
        fn build(&mut self) {
            let Self {
                world,
                plan,
                blocks,
                reveals,
                pending,
                ..
            } = self;
            plan.regenerate(|slot| replace_block(world, blocks, slot));
            for (block, mut reveal) in reveals.iter_mut(world) {
                reveal.elapsed += 1.;
                if reveal.elapsed >= reveal.delay + reveal.duration {
                    pending.push(block);
                }
            }
            for block in pending.drain(..) {
                world.entity_mut(block).remove::<Reveal>();
            }
        }

        fn mine(&mut self) {
            let Self {
                world,
                plan,
                blocks,
                players,
                mined,
                damages,
                positions,
                ..
            } = self;
            for (i, &player) in players.iter().enumerate() {
                if !plan.swings(i) {
                    continue;
                }
                // The link went with the block if the block is gone
                let Ok(&Mining(block)) = mined.get(world, player) else {
                    world
                        .entity_mut(player)
                        .insert(Mining(blocks[plan.lode(i)]));
                    continue;
                };
                let mut damage = damages.get_mut(world, block).unwrap();
                if damage.hits + 1. < damage.hits_to_break {
                    damage.hits += 1.;
                } else {
                    let at = positions.get(world, block).unwrap();
                    let slot = (at.z * 32. + at.x) as usize;
                    replace_block(world, blocks, slot);
                }
            }
        }

        fn equip(&mut self) {
            let Self {
                world,
                plan,
                players,
                held,
                carried,
                items,
                pending,
                ..
            } = self;
            let (i, tool) = plan.equip();
            let player = players[i];
            if let Ok(held) = held.get(world, player) {
                pending.extend(held.iter());
            }
            for held in pending.drain(..) {
                world.entity_mut(held).remove::<HeldBy>();
            }
            if let Ok(carried) = carried.get(world, player) {
                for (item, data) in items.iter_many(world, carried.iter()).flatten() {
                    if data.kind == tool {
                        pending.push(item);
                    }
                }
            }
            for item in pending.drain(..) {
                world.entity_mut(item).insert(HeldBy(player));
            }
        }

        fn steer(&mut self) {
            let Self {
                world,
                plan,
                steered,
                wanderers,
                steering,
                characters,
                pending,
                ..
            } = self;
            let frames = plan.frames as f64;
            let delta = world.resource::<Time>().delta;
            // One borrow covers every field of a write, so it is recorded once and not once per field.
            for mut input in steered.iter_mut(world) {
                let input = &mut *input;
                input.x = harness::sin(frames / 40.);
                input.y = harness::cos(frames / 40.);
                input.jump = plan.frames % 64 == 0;
            }
            for (mut wander, mut input, riders) in wanderers.iter_mut(world) {
                // A pig that someone rides is steered by its rider
                if riders.is_some_and(|riders| riders.iter().next().is_some()) {
                    continue;
                }
                let wander = &mut *wander;
                let input = &mut *input;
                wander.timer -= delta;
                if wander.timer <= 0. {
                    let rests = wander.heading_x != 0. || wander.heading_y != 0.;
                    wander.heading_x = if rests { 0. } else { wander.speed };
                    wander.heading_y = if rests { 0. } else { -wander.speed };
                    wander.timer = if rests {
                        wander.min_rest
                    } else {
                        wander.max_walk
                    };
                }
                input.x = wander.heading_x;
                input.y = wander.heading_y;
                input.jump = false;
            }
            let (riders, mut mounts) = steering.get_mut(world).unwrap();
            for (rides, input) in &riders {
                let mut pig = mounts.get_mut(rides.0).unwrap();
                let pig = &mut *pig;
                pig.x = input.x;
                pig.y = input.y;
                pig.jump = input.jump;
            }

            let delta = world.resource::<Time>().delta;
            let (mut walkers, first_person) = characters.get_mut(world).unwrap();
            for (character, controller, input, mut rotation, mut velocity, grounded, followers) in
                &mut walkers
            {
                let velocity = &mut *velocity;
                let change = 1f64.min(controller.acceleration * delta);
                velocity.x += (input.x * controller.max_speed - velocity.x) * change;
                velocity.z += (-input.y * controller.max_speed - velocity.z) * change;
                let camera = followers
                    .and_then(|views| views.iter().find(|&view| first_person.contains(view)));
                if camera.is_none() {
                    rotation.y += (input.x - rotation.y) * controller.turn_speed * delta;
                }
                if grounded && input.jump {
                    velocity.y = controller.jump_speed;
                    pending.push(character);
                } else if !grounded {
                    velocity.y += controller.gravity * delta;
                }
            }
            for character in pending.drain(..) {
                world.entity_mut(character).remove::<IsGrounded>();
            }
        }

        fn collide(&mut self) {
            let Self {
                world,
                plan,
                grid,
                moving,
                bodies,
                gaits,
                landings,
                transitions,
                ..
            } = self;
            let delta = world.resource::<Time>().delta;
            let depth = plan.depth as f64;
            for (mut position, velocity) in moving.iter_mut(world) {
                let position = &mut *position;
                position.x = 31f64.min(0f64.max(position.x + velocity.x * delta));
                position.y += velocity.y * delta;
                position.z = (depth - 1.).min(0f64.max(position.z + velocity.z * delta));
            }
            let grid = grid.lock().unwrap();
            let (mut falling, planes, solids) = bodies.get_mut(world).unwrap();
            for (body, mut position, mut velocity, collider) in &mut falling {
                let mut floor = f64::NEG_INFINITY;
                for (_, plane) in &planes {
                    floor = floor.max(plane.y);
                }
                for x in -1..=1 {
                    for z in -1..=1 {
                        let cell = cell_of(position.x + x as f64, position.z + z as f64);
                        let Some(&block) = grid.get(&cell) else {
                            continue;
                        };
                        let Ok((cube, at)) = solids.get(block) else {
                            continue;
                        };
                        let reach_x = (cube.size.x + collider.size.x) / 2.;
                        let reach_z = (cube.size.z + collider.size.z) / 2.;
                        let overlaps_x = (at.x - position.x).abs() < reach_x;
                        let overlaps_z = (at.z - position.z).abs() < reach_z;
                        if overlaps_x && overlaps_z {
                            floor = floor.max(at.y + cube.size.y / 2.);
                        }
                    }
                }
                let rest = floor + collider.size.y / 2.;
                if position.y <= rest && velocity.y <= 0. {
                    position.y = rest;
                    velocity.y = 0.;
                    landings.push((body, true));
                } else if position.y > rest {
                    landings.push((body, false));
                }
            }
            drop(grid);
            for (body, grounded) in landings.drain(..) {
                if grounded {
                    world.entity_mut(body).insert(IsGrounded);
                } else {
                    world.entity_mut(body).remove::<IsGrounded>();
                }
            }
            for (character, velocity, grounded, idle, walking, airborne) in gaits.iter(world) {
                let speed = velocity.x.abs() + velocity.z.abs();
                let (gait, held) = if !grounded {
                    (Gait::Airborne, airborne)
                } else if speed > 0.1 {
                    (Gait::Walking, walking)
                } else {
                    (Gait::Idle, idle)
                };
                if !held {
                    transitions.push((character, gait));
                }
            }
            for (character, gait) in transitions.drain(..) {
                enter(world, character, gait);
            }
        }

        fn ride(&mut self) {
            let Self {
                world,
                plan,
                pigs,
                players,
                mounted,
                seated,
                cameras,
                ..
            } = self;
            if let Some((i, pig)) = plan.ride() {
                let player = players[i];
                if mounted.get(world, player).is_ok() {
                    world.entity_mut(player).remove::<Rides>();
                    world.entity_mut(player).insert(Velocity {
                        x: 0.,
                        y: 8.,
                        z: 0.,
                    });
                    enter(world, player, Gait::Airborne);
                } else {
                    // A rider without a velocity drops out of every physics walk
                    world.entity_mut(player).remove::<(Velocity, IsGrounded)>();
                    world.entity_mut(player).insert(Rides(pigs[pig]));
                    enter(world, player, Gait::Riding);
                }
            }
            let (mut riders, mounts) = seated.get_mut(world).unwrap();
            for (rides, mut position, mut rotation) in &mut riders {
                let (at, rideable, facing) = mounts.get(rides.0).unwrap();
                let position = &mut *position;
                position.x = at.x + rideable.seat.x;
                position.y = at.y + rideable.seat.y;
                position.z = at.z + rideable.seat.z;
                rotation.y = facing.y;
            }
            let (mut views, targets) = cameras.get_mut(world).unwrap();
            for (follows, mut position) in &mut views {
                let at = targets.get(follows.0).unwrap();
                let position = &mut *position;
                position.x = at.x;
                position.y = at.y + 4.;
                position.z = at.z + 6.;
            }
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let mut world = World::new();
            world.insert_resource(Time { delta: 1. / 60. });
            let plan = Plan::new(count);

            // The grid follows the blocks as they come and go. A block that leaves can still
            // be read.
            let grid = Grid::default();
            let cells = grid.clone();
            world.add_observer(move |event: On<Add<Block>>, positions: Query<&Position>| {
                if let Ok(at) = positions.get(event.entity) {
                    cells
                        .lock()
                        .unwrap()
                        .insert(cell_of(at.x, at.z), event.entity);
                }
            });
            let cells = grid.clone();
            world.add_observer(
                move |event: On<Remove<Block>>, positions: Query<&Position>| {
                    if let Ok(at) = positions.get(event.entity) {
                        cells.lock().unwrap().remove(&cell_of(at.x, at.z));
                    }
                },
            );

            let blocks = (0..plan.blocks)
                .map(|slot| spawn_block(&mut world, slot))
                .collect();
            world.spawn((
                PlaneCollider {
                    normal: Vec3 {
                        x: 0.,
                        y: 1.,
                        z: 0.,
                    },
                },
                Position {
                    x: 0.,
                    y: 0.,
                    z: 0.,
                },
            ));

            let pigs = (0..plan.pigs)
                .map(|i| {
                    let (x, z) = plan.sty(i);
                    world
                        .spawn((
                            Pig,
                            Wander {
                                heading_x: 0.,
                                heading_y: 0.,
                                timer: i as f64 / plan.pigs as f64,
                                blocked: 0.,
                                min_rest: 1.,
                                max_rest: 4.,
                                min_walk: 1.,
                                max_walk: 3.,
                                speed: 0.25,
                            },
                            Rideable {
                                seat: Vec3 {
                                    x: 0.,
                                    y: 0.75,
                                    z: 0.3,
                                },
                            },
                            CharacterController {
                                max_speed: 7.,
                                acceleration: 40.,
                                friction: 70.,
                                gravity: -24.,
                                jump_speed: 8.,
                                turn_speed: 6.,
                            },
                            (Locomotion, IsIdle),
                            Input {
                                x: 0.,
                                y: 0.,
                                jump: false,
                                mount: false,
                            },
                            Position { x, y: 2., z },
                            Rotation {
                                x: 0.,
                                y: 0.,
                                z: 0.,
                                w: 1.,
                            },
                            Velocity {
                                x: 0.,
                                y: 0.,
                                z: 0.,
                            },
                            BoxCollider {
                                size: Vec3 {
                                    x: 0.9,
                                    y: 0.9,
                                    z: 0.9,
                                },
                            },
                        ))
                        .id()
                })
                .collect();
            let players: Vec<Entity> = (0..plan.players)
                .map(|i| {
                    let (x, z) = plan.camp(i);
                    world
                        .spawn((
                            Player,
                            CharacterController {
                                max_speed: 5.,
                                acceleration: 50.,
                                friction: 70.,
                                gravity: -24.,
                                jump_speed: 8.,
                                turn_speed: 10.,
                            },
                            (Locomotion, IsIdle),
                            Input {
                                x: 0.,
                                y: 0.,
                                jump: false,
                                mount: false,
                            },
                            Position { x, y: 3., z },
                            Rotation {
                                x: 0.,
                                y: 0.,
                                z: 0.,
                                w: 1.,
                            },
                            Velocity {
                                x: 0.,
                                y: 0.,
                                z: 0.,
                            },
                            BoxCollider {
                                size: Vec3 {
                                    x: 0.6,
                                    y: 2.,
                                    z: 0.6,
                                },
                            },
                        ))
                        .id()
                })
                .collect();
            let hammers: Vec<Entity> = players
                .iter()
                .map(|&player| {
                    [Tool::Hammer, Tool::Block, Tool::Torch]
                        .map(|kind| world.spawn((Item { kind }, CarriedBy(player))).id())[0]
                })
                .collect();
            for (i, &player) in players.iter().enumerate() {
                world.entity_mut(hammers[i]).insert(HeldBy(player));
                let mut camera = world.spawn((
                    Camera,
                    Position {
                        x: 0.,
                        y: 0.,
                        z: 0.,
                    },
                    Rotation {
                        x: 0.,
                        y: 0.,
                        z: 0.,
                        w: 1.,
                    },
                    Follows(player),
                ));
                if i & 1 == 1 {
                    camera.insert(IsFirstPerson);
                }
            }

            Self {
                reveals: world.query(),
                mined: world.query(),
                damages: world.query(),
                positions: world.query(),
                held: world.query(),
                carried: world.query(),
                items: world.query(),
                steered: world.query_filtered(),
                wanderers: world.query_filtered(),
                steering: SystemState::new(&mut world),
                characters: SystemState::new(&mut world),
                moving: world.query(),
                mounted: world.query(),
                bodies: SystemState::new(&mut world),
                gaits: world.query_filtered(),
                seated: SystemState::new(&mut world),
                cameras: SystemState::new(&mut world),
                pending: Vec::new(),
                landings: Vec::new(),
                transitions: Vec::new(),
                world,
                plan,
                grid,
                blocks,
                pigs,
                players,
            }
        }

        fn frame(&mut self) {
            self.build();
            self.mine();
            self.equip();
            self.steer();
            self.collide();
            self.ride();
            self.plan.advance();
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &character in self.players.iter().chain(&self.pigs) {
                let at = self.world.get::<Position>(character).unwrap();
                let facing = self.world.get::<Rotation>(character).unwrap();
                sum += at.x + at.y * 2. + at.z * 3. + facing.y;
            }
            vec![sum]
        }

        fn check(&mut self) {
            let Self {
                world,
                grid,
                blocks,
                players,
                ..
            } = self;
            let alive = world
                .query_filtered::<(), With<Block>>()
                .iter(world)
                .count();
            assert_eq!(alive, blocks.len());
            assert_eq!(grid.lock().unwrap().len(), blocks.len());
            let mut carried = world.query_filtered::<(), (With<Item>, With<CarriedBy>)>();
            assert_eq!(carried.iter(world).count(), players.len() * 3);
            let mut held = world.query_filtered::<(), (With<Item>, With<HeldBy>)>();
            assert_eq!(held.iter(world).count(), players.len());
            assert!(self.checksum()[0].is_finite());
        }
    }
}

mod flecs {
    use crate::harness::spawn;
    use crate::{Cells, Gait, Material, Plan, Tool, Vec3, cell_of, harness};
    use flecs_ecs::prelude::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    /// The clock of the app, which lives on the world.
    #[derive(Component)]
    struct Time {
        delta: f64,
    }

    #[derive(Component, Clone)]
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
    #[derive(Component, Clone)]
    struct Rotation {
        x: f64,
        y: f64,
        z: f64,
        w: f64,
    }
    #[derive(Component, Clone)]
    struct BoxCollider {
        size: Vec3,
    }
    #[derive(Component)]
    struct PlaneCollider {
        normal: Vec3,
    }
    #[derive(Component)]
    struct IsGrounded;

    #[derive(Component)]
    struct Block;
    #[derive(Component)]
    struct Terrain;
    #[derive(Component)]
    struct BlockKind {
        kind: Material,
    }
    #[derive(Component)]
    struct BlockDamage {
        hits: f64,
        hits_to_break: f64,
    }
    #[derive(Component)]
    struct Reveal {
        delay: f64,
        elapsed: f64,
        duration: f64,
    }

    #[derive(Component)]
    struct Player;
    #[derive(Component)]
    struct Pig;
    #[derive(Component, Clone)]
    struct Rideable {
        seat: Vec3,
    }
    #[derive(Component)]
    struct Wander {
        heading_x: f64,
        heading_y: f64,
        timer: f64,
        blocked: f64,
        min_rest: f64,
        max_rest: f64,
        min_walk: f64,
        max_walk: f64,
        speed: f64,
    }
    #[derive(Component)]
    struct CharacterController {
        max_speed: f64,
        acceleration: f64,
        friction: f64,
        gravity: f64,
        jump_speed: f64,
        turn_speed: f64,
    }
    #[derive(Component)]
    struct Input {
        x: f64,
        y: f64,
        jump: bool,
        mount: bool,
    }

    /// The machine. A character with it holds the tag of exactly one state.
    #[derive(Component)]
    struct Locomotion;
    #[derive(Component)]
    struct IsIdle;
    #[derive(Component)]
    struct IsWalking;
    #[derive(Component)]
    struct IsAirborne;
    #[derive(Component)]
    struct IsRiding;

    #[derive(Component)]
    struct Item {
        kind: Tool,
    }
    #[derive(Component)]
    struct Camera;
    #[derive(Component)]
    struct IsFirstPerson;

    #[derive(Component)]
    struct CarriedBy;
    #[derive(Component)]
    struct HeldBy;
    /// No walk asks for it, so it stays out of the tables. A pair in the table would make one for
    /// every block that is mined.
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Mining;
    #[derive(Component)]
    struct Rides;
    #[derive(Component)]
    struct Follows;

    /// The grid lives outside the world, and the observers that keep it hold a handle to it.
    type Grid = Rc<RefCell<Cells<Entity>>>;

    pub struct Sim {
        plan: Plan,
        grid: Grid,
        blocks: Vec<Entity>,
        pigs: Vec<Entity>,
        players: Vec<Entity>,
        /// The tag of each state of the machine, in the order of `Gait`.
        gaits: [Entity; 4],
        reveals: Query<&'static mut Reveal>,
        steered: Query<&'static mut Input>,
        wanderers: Query<(&'static mut Wander, &'static mut Input, &'static Time)>,
        steering: Query<&'static Input>,
        characters: Query<(
            &'static CharacterController,
            &'static Input,
            &'static Time,
            &'static mut Rotation,
            &'static mut Velocity,
        )>,
        moving: Query<(&'static mut Position, &'static Velocity, &'static Time)>,
        planes: Query<(&'static PlaneCollider, &'static Position)>,
        bodies: Query<(
            &'static mut Position,
            &'static mut Velocity,
            &'static BoxCollider,
        )>,
        walkers: Query<&'static Velocity>,
        seated: Query<(&'static mut Position, &'static mut Rotation)>,
        cameras: Query<&'static mut Position>,
        /// Grouped by player, so the items of one player are walked without the others.
        carried: Query<&'static Item>,
        // Structural changes a walk asks for, applied after it.
        pending: Vec<Entity>,
        landings: Vec<(Entity, bool)>,
        transitions: Vec<(Entity, Gait)>,
        world: World,
    }

    fn spawn_block(world: &World, slot: usize) -> Entity {
        let at = Position {
            x: (slot % 32) as f64,
            y: 0.5,
            z: (slot / 32) as f64,
        };
        // Leaves are neither solid nor mined
        if slot % 4 == 3 {
            let kind = BlockKind {
                kind: Material::Leaves,
            };
            return spawn!(world, [Block::id(), Terrain::id()], kind, at);
        }
        spawn!(
            world,
            [Block::id(), Terrain::id()],
            BlockKind {
                kind: Material::Dirt
            },
            at,
            BoxCollider {
                size: Vec3 {
                    x: 1.,
                    y: 1.,
                    z: 1.
                }
            },
            BlockDamage {
                hits: 0.,
                hits_to_break: 3.
            }
        )
    }

    fn replace_block(world: &World, blocks: &mut [Entity], slot: usize) {
        world.entity_from_id(blocks[slot]).destruct();
        blocks[slot] = spawn_block(world, slot);
        world.entity_from_id(blocks[slot]).set(Reveal {
            delay: 0.,
            elapsed: 0.,
            duration: 24.,
        });
    }

    /// Leaves the state the character is in and enters another.
    fn enter(character: EntityView, gaits: &[Entity; 4], gait: Gait) {
        if let Some(&current) = gaits.iter().find(|&&state| character.has(state)) {
            character.remove(current);
        }
        character.add(gaits[gait as usize]);
    }

    impl Sim {
        fn build(&mut self) {
            let Self {
                world,
                plan,
                blocks,
                reveals,
                pending,
                ..
            } = self;
            plan.regenerate(|slot| replace_block(world, blocks, slot));
            reveals.each_entity(|block, reveal| {
                reveal.elapsed += 1.;
                if reveal.elapsed >= reveal.delay + reveal.duration {
                    pending.push(block.id());
                }
            });
            for block in pending.drain(..) {
                world.entity_from_id(block).remove(Reveal::id());
            }
        }

        fn mine(&mut self) {
            let Self {
                world,
                plan,
                blocks,
                players,
                ..
            } = self;
            for (i, &player) in players.iter().enumerate() {
                if !plan.swings(i) {
                    continue;
                }
                let player = world.entity_from_id(player);
                // The pair went with the block if the block is gone
                let Some(block) = player.target(Mining, 0) else {
                    player.add((Mining, blocks[plan.lode(i)]));
                    continue;
                };
                let breaks = block.get::<&mut BlockDamage>(|damage| {
                    if damage.hits + 1. < damage.hits_to_break {
                        damage.hits += 1.;
                        return false;
                    }
                    true
                });
                if breaks {
                    let at = block.cloned::<&Position>();
                    let slot = (at.z * 32. + at.x) as usize;
                    replace_block(world, blocks, slot);
                }
            }
        }

        fn equip(&mut self) {
            let Self {
                world,
                plan,
                players,
                carried,
                pending,
                ..
            } = self;
            let (i, tool) = plan.equip();
            let player = world.entity_from_id(players[i]);
            player.each_child_of(HeldBy::id(), |held| pending.push(held.id()));
            for held in pending.drain(..) {
                world.entity_from_id(held).remove((HeldBy, player));
            }
            carried.set_group(player).each_entity(|item, data| {
                if data.kind == tool {
                    pending.push(item.id());
                }
            });
            for item in pending.drain(..) {
                world.entity_from_id(item).add((HeldBy, player));
            }
        }

        fn steer(&mut self) {
            let Self {
                world,
                plan,
                steered,
                wanderers,
                steering,
                characters,
                pending,
                ..
            } = self;
            let frames = plan.frames as f64;
            steered.each(|input| {
                input.x = harness::sin(frames / 40.);
                input.y = harness::cos(frames / 40.);
                input.jump = plan.frames % 64 == 0;
            });
            wanderers.each_entity(|pig, (wander, input, time)| {
                // A pig that someone rides is steered by its rider
                if pig.count_relationship(Rides::id()) != 0 {
                    return;
                }
                wander.timer -= time.delta;
                if wander.timer <= 0. {
                    let rests = wander.heading_x != 0. || wander.heading_y != 0.;
                    wander.heading_x = if rests { 0. } else { wander.speed };
                    wander.heading_y = if rests { 0. } else { -wander.speed };
                    wander.timer = if rests {
                        wander.min_rest
                    } else {
                        wander.max_walk
                    };
                }
                input.x = wander.heading_x;
                input.y = wander.heading_y;
                input.jump = false;
            });
            steering.each_iter(|it, _, input| {
                it.pair(1).second_id().get::<&mut Input>(|pig| {
                    pig.x = input.x;
                    pig.y = input.y;
                    pig.jump = input.jump;
                });
            });

            characters.each_entity(|character, (controller, input, time, rotation, velocity)| {
                let grounded = character.has(IsGrounded::id());
                let change = 1f64.min(controller.acceleration * time.delta);
                velocity.x += (input.x * controller.max_speed - velocity.x) * change;
                velocity.z += (-input.y * controller.max_speed - velocity.z) * change;
                let mut first_person = false;
                character.each_child_of(Follows::id(), |camera| {
                    first_person |= camera.has(Camera::id()) && camera.has(IsFirstPerson::id());
                });
                if !first_person {
                    rotation.y += (input.x - rotation.y) * controller.turn_speed * time.delta;
                }
                if grounded && input.jump {
                    velocity.y = controller.jump_speed;
                    pending.push(character.id());
                } else if !grounded {
                    velocity.y += controller.gravity * time.delta;
                }
            });
            for character in pending.drain(..) {
                world.entity_from_id(character).remove(IsGrounded::id());
            }
        }

        fn collide(&mut self) {
            let Self {
                world,
                plan,
                grid,
                gaits,
                moving,
                planes,
                bodies,
                walkers,
                landings,
                transitions,
                ..
            } = self;
            let depth = plan.depth as f64;
            moving.each(|(position, velocity, time)| {
                position.x = 31f64.min(0f64.max(position.x + velocity.x * time.delta));
                position.y += velocity.y * time.delta;
                position.z = (depth - 1.).min(0f64.max(position.z + velocity.z * time.delta));
            });
            let grid = grid.borrow();
            bodies.each_entity(|body, (position, velocity, collider)| {
                let mut floor = f64::NEG_INFINITY;
                planes.each(|(_, plane)| floor = floor.max(plane.y));
                for x in -1..=1 {
                    for z in -1..=1 {
                        let cell = cell_of(position.x + x as f64, position.z + z as f64);
                        let Some(&block) = grid.get(&cell) else {
                            continue;
                        };
                        let block = world.entity_from_id(block);
                        if let Some((cube, at)) = block.try_cloned::<(&BoxCollider, &Position)>() {
                            let reach_x = (cube.size.x + collider.size.x) / 2.;
                            let reach_z = (cube.size.z + collider.size.z) / 2.;
                            let overlaps_x = (at.x - position.x).abs() < reach_x;
                            let overlaps_z = (at.z - position.z).abs() < reach_z;
                            if overlaps_x && overlaps_z {
                                floor = floor.max(at.y + cube.size.y / 2.);
                            }
                        }
                    }
                }
                let rest = floor + collider.size.y / 2.;
                if position.y <= rest && velocity.y <= 0. {
                    position.y = rest;
                    velocity.y = 0.;
                    landings.push((body.id(), true));
                } else if position.y > rest {
                    landings.push((body.id(), false));
                }
            });
            drop(grid);
            for (body, grounded) in landings.drain(..) {
                let body = world.entity_from_id(body);
                if grounded {
                    body.add(IsGrounded::id());
                } else {
                    body.remove(IsGrounded::id());
                }
            }
            walkers.each_entity(|character, velocity| {
                let speed = velocity.x.abs() + velocity.z.abs();
                let gait = if !character.has(IsGrounded::id()) {
                    Gait::Airborne
                } else if speed > 0.1 {
                    Gait::Walking
                } else {
                    Gait::Idle
                };
                if !character.has(gaits[gait as usize]) {
                    transitions.push((character.id(), gait));
                }
            });
            for (character, gait) in transitions.drain(..) {
                enter(world.entity_from_id(character), gaits, gait);
            }
        }

        fn ride(&mut self) {
            let Self {
                world,
                plan,
                pigs,
                players,
                gaits,
                seated,
                cameras,
                ..
            } = self;
            if let Some((i, pig)) = plan.ride() {
                let player = world.entity_from_id(players[i]);
                if let Some(mount) = player.target(Rides, 0) {
                    player.remove((Rides, mount));
                    player.set(Velocity {
                        x: 0.,
                        y: 8.,
                        z: 0.,
                    });
                    enter(player, gaits, Gait::Airborne);
                } else {
                    // A rider without a velocity drops out of every physics walk
                    player.remove(Velocity::id()).remove(IsGrounded::id());
                    player.add((Rides, pigs[pig]));
                    enter(player, gaits, Gait::Riding);
                }
            }
            seated.each_iter(|it, _, (position, rotation)| {
                let pig = it.pair(2);
                let (at, rideable, facing) = pig
                    .second_id()
                    .cloned::<(&Position, &Rideable, &Rotation)>();
                position.x = at.x + rideable.seat.x;
                position.y = at.y + rideable.seat.y;
                position.z = at.z + rideable.seat.z;
                rotation.y = facing.y;
            });
            cameras.each_iter(|it, _, position| {
                let at = it.pair(2).second_id().cloned::<&Position>();
                position.x = at.x;
                position.y = at.y + 4.;
                position.z = at.z + 6.;
            });
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let world = World::new();
            world.component::<Time>().add_trait::<flecs::Singleton>();
            world.set(Time { delta: 1. / 60. });
            world
                .component::<CarriedBy>()
                .add_trait::<flecs::Exclusive>();
            world.component::<HeldBy>().add_trait::<flecs::Exclusive>();
            world.component::<Mining>().add_trait::<flecs::Exclusive>();
            world.component::<Rides>().add_trait::<flecs::Exclusive>();
            world.component::<Follows>().add_trait::<flecs::Exclusive>();
            let plan = Plan::new(count);

            // The grid follows the blocks as they come and go. A block that leaves can still
            // be read.
            let grid = Grid::default();
            let cells = grid.clone();
            world
                .observer::<flecs::OnSet, &Position>()
                .with(Block::id())
                .each_entity(move |block, at| {
                    cells.borrow_mut().insert(cell_of(at.x, at.z), block.id());
                });
            let cells = grid.clone();
            world
                .observer::<flecs::OnRemove, &Position>()
                .with(Block::id())
                .each_entity(move |_, at| {
                    cells.borrow_mut().remove(&cell_of(at.x, at.z));
                });

            let blocks = (0..plan.blocks)
                .map(|slot| spawn_block(&world, slot))
                .collect();
            spawn!(
                world,
                PlaneCollider {
                    normal: Vec3 {
                        x: 0.,
                        y: 1.,
                        z: 0.
                    }
                },
                Position {
                    x: 0.,
                    y: 0.,
                    z: 0.
                },
            );

            let pigs = (0..plan.pigs)
                .map(|i| {
                    let (x, z) = plan.sty(i);
                    spawn!(
                        world,
                        [Pig::id(), Locomotion::id(), IsIdle::id()],
                        Wander {
                            heading_x: 0.,
                            heading_y: 0.,
                            timer: i as f64 / plan.pigs as f64,
                            blocked: 0.,
                            min_rest: 1.,
                            max_rest: 4.,
                            min_walk: 1.,
                            max_walk: 3.,
                            speed: 0.25,
                        },
                        Rideable {
                            seat: Vec3 {
                                x: 0.,
                                y: 0.75,
                                z: 0.3,
                            },
                        },
                        CharacterController {
                            max_speed: 7.,
                            acceleration: 40.,
                            friction: 70.,
                            gravity: -24.,
                            jump_speed: 8.,
                            turn_speed: 6.,
                        },
                        Input {
                            x: 0.,
                            y: 0.,
                            jump: false,
                            mount: false,
                        },
                        Position { x, y: 2., z },
                        Rotation {
                            x: 0.,
                            y: 0.,
                            z: 0.,
                            w: 1.,
                        },
                        Velocity {
                            x: 0.,
                            y: 0.,
                            z: 0.,
                        },
                        BoxCollider {
                            size: Vec3 {
                                x: 0.9,
                                y: 0.9,
                                z: 0.9,
                            },
                        }
                    )
                })
                .collect();
            let players: Vec<Entity> = (0..plan.players)
                .map(|i| {
                    let (x, z) = plan.camp(i);
                    spawn!(
                        world,
                        [Player::id(), Locomotion::id(), IsIdle::id()],
                        CharacterController {
                            max_speed: 5.,
                            acceleration: 50.,
                            friction: 70.,
                            gravity: -24.,
                            jump_speed: 8.,
                            turn_speed: 10.,
                        },
                        Input {
                            x: 0.,
                            y: 0.,
                            jump: false,
                            mount: false,
                        },
                        Position { x, y: 3., z },
                        Rotation {
                            x: 0.,
                            y: 0.,
                            z: 0.,
                            w: 1.,
                        },
                        Velocity {
                            x: 0.,
                            y: 0.,
                            z: 0.,
                        },
                        BoxCollider {
                            size: Vec3 {
                                x: 0.6,
                                y: 2.,
                                z: 0.6,
                            },
                        }
                    )
                })
                .collect();
            let hammers: Vec<Entity> = players
                .iter()
                .map(|&player| {
                    let carry = |kind| spawn!(world, [(CarriedBy, player)], Item { kind });
                    [Tool::Hammer, Tool::Block, Tool::Torch].map(carry)[0]
                })
                .collect();
            for (i, &player) in players.iter().enumerate() {
                world.entity_from_id(hammers[i]).add((HeldBy, player));
                let camera = spawn!(
                    world,
                    [Camera::id(), (Follows, player)],
                    Position {
                        x: 0.,
                        y: 0.,
                        z: 0.
                    },
                    Rotation {
                        x: 0.,
                        y: 0.,
                        z: 0.,
                        w: 1.
                    }
                );
                let camera = world.entity_from_id(camera);
                if i & 1 == 1 {
                    camera.add(IsFirstPerson::id());
                }
            }

            Self {
                gaits: [
                    world.component_id::<IsIdle>(),
                    world.component_id::<IsWalking>(),
                    world.component_id::<IsAirborne>(),
                    world.component_id::<IsRiding>(),
                ],
                reveals: world.query().set_cached().build(),
                steered: world.query().with(Player::id()).set_cached().build(),
                wanderers: world.query().set_cached().build(),
                steering: world
                    .query()
                    .with((Rides::id(), flecs::Wildcard::id()))
                    .set_cached()
                    .build(),
                characters: world.query().set_cached().build(),
                moving: world.query().set_cached().build(),
                planes: world.query().set_cached().build(),
                bodies: world.query().set_cached().build(),
                walkers: world
                    .query()
                    .with(Locomotion::id())
                    .without(IsRiding::id())
                    .set_cached()
                    .build(),
                seated: world
                    .query()
                    .with((Rides::id(), flecs::Wildcard::id()))
                    .set_cached()
                    .build(),
                cameras: world
                    .query()
                    .with(Camera::id())
                    .with((Follows::id(), flecs::Wildcard::id()))
                    .set_cached()
                    .build(),
                carried: world.query().group_by(CarriedBy::id()).set_cached().build(),
                pending: Vec::new(),
                landings: Vec::new(),
                transitions: Vec::new(),
                plan,
                grid,
                blocks,
                pigs,
                players,
                world,
            }
        }

        fn frame(&mut self) {
            self.build();
            self.mine();
            self.equip();
            self.steer();
            self.collide();
            self.ride();
            self.plan.advance();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &character in self.players.iter().chain(&self.pigs) {
                self.world
                    .entity_from_id(character)
                    .get::<(&Position, &Rotation)>(|(at, facing)| {
                        sum += at.x + at.y * 2. + at.z * 3. + facing.y;
                    });
            }
            vec![sum]
        }

        fn check(&mut self) {
            let Self {
                world,
                grid,
                blocks,
                players,
                ..
            } = self;
            assert_eq!(world.count(Block::id()) as usize, blocks.len());
            assert_eq!(grid.borrow().len(), blocks.len());
            let carried = world
                .query::<()>()
                .with(Item::id())
                .with((CarriedBy::id(), flecs::Wildcard::id()))
                .build()
                .count();
            assert_eq!(carried as usize, players.len() * 3);
            let held = world
                .query::<()>()
                .with(Item::id())
                .with((HeldBy::id(), flecs::Wildcard::id()))
                .build()
                .count();
            assert_eq!(held as usize, players.len());
            assert!(self.checksum()[0].is_finite());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
