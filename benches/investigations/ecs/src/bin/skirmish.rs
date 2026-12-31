#![allow(dead_code)]
//! scenarios/skirmish. Variant: `frame`.
#[path = "../harness.rs"]
mod harness;

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| {
        Some(if count == 512 {
            -3193.5312989087747
        } else {
            -54345.765027197034
        })
    },
    decimals: None,
};

/// Hashes an entity handle with one multiply, so the map from enemy to slot costs both engines
/// the same and no more than it costs the scenario.
#[derive(Default)]
struct HandleHasher(u64);

impl Hasher for HandleHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, _: &[u8]) {
        unreachable!("an entity handle hashes as one u64")
    }

    fn write_u64(&mut self, bits: u64) {
        self.0 = bits.wrapping_mul(0x9e37_79b9_0000_0001);
    }
}

/// The side of the frame that no engine owns, as the scenario keeps it beside its world.
struct State<E> {
    count: usize,
    players: Vec<E>,
    enemies: Vec<E>,
    slot_of: HashMap<E, usize, BuildHasherDefault<HandleHasher>>,
    frames: usize,
    shots: usize,
    killed: Vec<usize>,
}

impl<E: Copy + Eq + std::hash::Hash> State<E> {
    fn new(count: usize, players: Vec<E>, enemies: Vec<E>) -> Self {
        Self {
            count,
            slot_of: enemies
                .iter()
                .enumerate()
                .map(|(slot, &enemy)| (enemy, slot))
                .collect(),
            players,
            enemies,
            frames: 0,
            shots: 0,
            killed: Vec::new(),
        }
    }
}

/// The top speed of the enemy in a slot and where it starts.
fn enemy_of(slot: usize) -> (f64, [f64; 3]) {
    (
        5. + (slot % 5) as f64,
        [
            (slot % 100) as f64 - 50.,
            ((slot * 7) % 100) as f64 - 50.,
            0.,
        ],
    )
}

/// The enemy the next shot will meet, or -1 for a miss.
fn next_mark(shots: &mut usize, enemies: usize) -> f64 {
    let shot = *shots;
    *shots += 1;
    if shot & 1 == 1 {
        -1.
    } else {
        ((shot >> 1) & (enemies - 1)) as f64
    }
}

/// What the shield walk asks for, applied after the walk.
enum Flash {
    Show,
    Hide,
    Drop,
}

/// The player whose shield flashes this frame.
fn shielded(frames: usize, players: usize) -> Option<usize> {
    (frames & 7 == 0).then(|| (frames >> 3) & (players - 1))
}

mod bevy {
    use crate::harness::{cos, sin};
    use crate::{Flash, State};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;

    /// The clock of the app, which lives on the world.
    #[derive(Resource)]
    struct Time {
        delta: f64,
    }

    #[derive(Component)]
    struct Transform {
        position: [f64; 3],
        quaternion: [f64; 4],
    }
    impl Default for Transform {
        fn default() -> Self {
            Self {
                position: [0.; 3],
                quaternion: [0., 0., 0., 1.],
            }
        }
    }
    #[derive(Component)]
    struct Movement {
        velocity: [f64; 3],
        force: [f64; 3],
        thrust: f64,
        max_speed: f64,
        damping: f64,
    }
    impl Default for Movement {
        fn default() -> Self {
            Self {
                velocity: [0.; 3],
                force: [0.; 3],
                thrust: 1.,
                max_speed: 10.,
                damping: 0.9,
            }
        }
    }
    #[derive(Component)]
    struct AutoRotate {
        speed: f64,
        angle: f64,
    }

    #[derive(Component)]
    struct IsPlayer;
    #[derive(Component)]
    struct Gun {
        cooldown: f64,
    }
    // Shields and the mark of the dying come and go, so they use the storage Bevy has for
    // components that are added and removed often.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Shield {
        duration: f64,
        age: f64,
    }
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsShieldVisible;

    #[derive(Component)]
    struct IsEnemy;
    #[derive(Component)]
    struct Avoidance {
        range: f64,
    }
    #[derive(Component)]
    #[relationship(relationship_target = TargetedBy)]
    struct Targeting(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = Targeting)]
    struct TargetedBy(Vec<Entity>);

    #[derive(Component)]
    struct Bullet {
        speed: f64,
        direction: [f64; 3],
        age: f64,
        mark: f64,
    }
    #[derive(Component)]
    #[relationship(relationship_target = Bullets)]
    struct FiredBy(Entity);
    /// Bullets are despawned with the player that fired them.
    #[derive(Component)]
    #[relationship_target(relationship = FiredBy, linked_spawn)]
    struct Bullets(Vec<Entity>);

    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsDying;
    #[derive(Component)]
    struct Explosion {
        duration: f64,
        age: f64,
        count: f64,
    }

    type Chasers = Query<
        'static,
        'static,
        (
            &'static Transform,
            &'static mut Movement,
            &'static Targeting,
        ),
        With<IsEnemy>,
    >;
    type Avoiders = Query<
        'static,
        'static,
        (
            Entity,
            &'static Avoidance,
            &'static Transform,
            &'static mut Movement,
        ),
    >;
    type Shots = Query<'static, 'static, (Entity, &'static mut Bullet, &'static mut Transform)>;

    pub struct Sim {
        world: World,
        state: State<Entity>,
        // A walk that also reads or writes other entities takes the queries a system would.
        chase: SystemState<(Chasers, Query<'static, 'static, &'static Transform>)>,
        avoid: SystemState<(
            Avoiders,
            Query<'static, 'static, &'static Transform, With<Avoidance>>,
        )>,
        guns: QueryState<&'static mut Gun>,
        transforms: QueryState<&'static Transform>,
        advance: QueryState<(&'static mut Transform, &'static mut Movement)>,
        spin: QueryState<(&'static mut Transform, &'static mut AutoRotate)>,
        shoot: SystemState<(Shots, Query<'static, 'static, &'static mut Movement>)>,
        casualties: QueryState<&'static Transform, (With<IsDying>, With<IsEnemy>)>,
        dying: QueryState<Entity, With<IsDying>>,
        shields: QueryState<(Entity, &'static mut Shield)>,
        explosions: QueryState<(Entity, &'static mut Explosion)>,
        // Structural changes a walk asks for, applied after it.
        doomed: Vec<Entity>,
        /// The entities the bullets change, each with whether it starts to die or is destroyed.
        struck: Vec<(Entity, bool)>,
        blasts: Vec<[f64; 3]>,
        flashes: Vec<(Entity, Flash)>,
    }

    fn spawn_enemy(world: &mut World, players: &[Entity], slot: usize) -> Entity {
        let (max_speed, position) = crate::enemy_of(slot);
        world
            .spawn((
                IsEnemy,
                Avoidance { range: 1.5 },
                AutoRotate {
                    speed: 1.,
                    angle: 0.,
                },
                Movement {
                    thrust: 0.5,
                    damping: 0.98,
                    max_speed,
                    ..Default::default()
                },
                Transform {
                    position,
                    ..Default::default()
                },
            ))
            .insert(Targeting(players[slot % players.len()]))
            .id()
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let mut world = World::new();
            world.insert_resource(Time { delta: 1. / 60. });
            let players: Vec<Entity> = (0..count / 64)
                .map(|i| {
                    world
                        .spawn((
                            IsPlayer,
                            Gun {
                                cooldown: (i & 1) as f64,
                            },
                            Transform {
                                position: [i as f64 * 8., 0., 0.],
                                ..Default::default()
                            },
                            Movement {
                                velocity: [0.25, 0.125, 0.],
                                max_speed: 50.,
                                damping: 0.99,
                                thrust: 2.,
                                ..Default::default()
                            },
                        ))
                        .id()
                })
                .collect();
            let enemies = (0..count / 2)
                .map(|slot| spawn_enemy(&mut world, &players, slot))
                .collect();
            Self {
                chase: SystemState::new(&mut world),
                avoid: SystemState::new(&mut world),
                guns: world.query(),
                transforms: world.query(),
                advance: world.query(),
                spin: world.query(),
                shoot: SystemState::new(&mut world),
                casualties: world.query_filtered(),
                dying: world.query_filtered(),
                shields: world.query(),
                explosions: world.query(),
                doomed: Vec::new(),
                struck: Vec::new(),
                blasts: Vec::new(),
                flashes: Vec::new(),
                state: State::new(count, players, enemies),
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                state,
                doomed,
                struck,
                blasts,
                flashes,
                ..
            } = self;
            let State {
                players,
                enemies,
                slot_of,
                frames,
                shots,
                killed,
                ..
            } = state;

            // Refill the enemies that died last frame.
            for slot in killed.drain(..) {
                slot_of.remove(&enemies[slot]);
                enemies[slot] = spawn_enemy(world, players, slot);
                slot_of.insert(enemies[slot], slot);
            }

            // Chase
            let delta = world.resource::<Time>().delta;
            let (mut chasers, targets) = self.chase.get_mut(world).unwrap();
            for (transform, movement, target) in &mut chasers {
                let movement = movement.into_inner();
                let [x, y, _] = targets.get(target.0).unwrap().position;
                let dx = x - transform.position[0];
                let dy = y - transform.position[1];
                let reach = (movement.thrust * delta * 60.) / ((dx * dx + dy * dy).sqrt() + 1.);
                movement.velocity[0] = movement.velocity[0] * movement.damping + dx * reach;
                movement.velocity[1] = movement.velocity[1] * movement.damping + dy * reach;
            }

            // Avoid. A neighbor that is gone or holds no Avoidance is passed over.
            let delta = world.resource::<Time>().delta;
            let (mut avoiders, others) = self.avoid.get_mut(world).unwrap();
            let mask = enemies.len() - 1;
            for (enemy, avoidance, transform, movement) in &mut avoiders {
                let movement = movement.into_inner();
                let slot = slot_of[&enemy];
                let mut x = 0.;
                let mut y = 0.;
                for i in 1..=3 {
                    let Ok(other) = others.get(enemies[(slot + i) & mask]) else {
                        continue;
                    };
                    x += other.position[0] - transform.position[0];
                    y += other.position[1] - transform.position[1];
                }
                let push = (avoidance.range * delta * 60.) / ((x * x + y * y).sqrt() + 1.);
                movement.velocity[0] -= x * push;
                movement.velocity[1] -= y * push;
            }

            // Fire, in the order of the players.
            for &player in players.iter() {
                let mut gun = self.guns.get_mut(world, player).unwrap();
                let cooldown = gun.cooldown;
                gun.cooldown = if cooldown == 0. { 1. } else { 0. };
                if cooldown != 0. {
                    continue;
                }
                let mark = crate::next_mark(shots, enemies.len());
                let &Transform {
                    position,
                    quaternion,
                } = self.transforms.get(world, player).unwrap();
                world
                    .spawn((
                        Transform {
                            position,
                            quaternion,
                        },
                        Bullet {
                            speed: 1.,
                            direction: [0., 1., 0.],
                            age: 0.,
                            mark,
                        },
                    ))
                    .insert(FiredBy(player));
            }

            // Move
            let delta = world.resource::<Time>().delta;
            for (transform, movement) in self.advance.iter_mut(world) {
                let transform = transform.into_inner();
                let movement = movement.into_inner();
                let x = movement.velocity[0];
                let y = movement.velocity[1];
                let speed = (x * x + y * y).sqrt();
                let scale = if speed > movement.max_speed {
                    movement.max_speed / speed
                } else {
                    1.
                };
                movement.velocity[0] = x * scale + movement.force[0];
                movement.velocity[1] = y * scale + movement.force[1];
                movement.force[0] *= 0.95;
                movement.force[1] *= 0.95;
                transform.position[0] += movement.velocity[0] * delta;
                transform.position[1] += movement.velocity[1] * delta;
            }
            let delta = world.resource::<Time>().delta;
            for (transform, spin) in self.spin.iter_mut(world) {
                let transform = transform.into_inner();
                let spin = spin.into_inner();
                spin.angle += spin.speed * delta;
                transform.quaternion[2] = sin(spin.angle / 2.);
                transform.quaternion[3] = cos(spin.angle / 2.);
            }

            // Fight
            let (mut bullets, mut movements) = self.shoot.get_mut(world).unwrap();
            for (entity, bullet, transform) in &mut bullets {
                let bullet = bullet.into_inner();
                let transform = transform.into_inner();
                transform.position[0] += bullet.direction[0] * bullet.speed;
                transform.position[1] += bullet.direction[1] * bullet.speed;
                bullet.age += 1.;
                if bullet.age == 32. {
                    struck.push((entity, false));
                } else if bullet.age == 16. && bullet.mark >= 0. {
                    let slot = bullet.mark as usize;
                    let mut movement = movements.get_mut(enemies[slot]).unwrap();
                    let force = movement.force;
                    movement.force = [force[0] + 1., force[1], force[2]];
                    struck.push((enemies[slot], true));
                    struck.push((entity, true));
                    killed.push(slot);
                }
            }
            for (entity, dying) in struck.drain(..) {
                if dying {
                    world.entity_mut(entity).insert(IsDying);
                } else {
                    world.despawn(entity);
                }
            }
            blasts.extend(
                self.casualties
                    .iter(world)
                    .map(|transform| transform.position),
            );
            for position in blasts.drain(..) {
                world.spawn((
                    Explosion {
                        duration: 30.,
                        age: 0.,
                        count: 12.,
                    },
                    Transform {
                        position,
                        ..Default::default()
                    },
                ));
            }
            doomed.extend(self.dying.iter(world));
            for entity in doomed.drain(..) {
                world.despawn(entity);
            }

            // Expire
            if let Some(index) = crate::shielded(*frames, players.len()) {
                let player = players[index];
                if let Ok((_, mut shield)) = self.shields.get_mut(world, player) {
                    shield.age = 0.;
                } else {
                    world.entity_mut(player).insert(Shield {
                        duration: 16.,
                        age: 0.,
                    });
                }
            }
            for (player, mut shield) in self.shields.iter_mut(world) {
                shield.age += 1.;
                let flash = if shield.age >= shield.duration {
                    Flash::Drop
                } else if shield.age as i32 & 4 != 0 {
                    Flash::Show
                } else {
                    Flash::Hide
                };
                flashes.push((player, flash));
            }
            for (player, flash) in flashes.drain(..) {
                let mut player = world.entity_mut(player);
                match flash {
                    Flash::Show => player.insert(IsShieldVisible),
                    Flash::Hide => player.remove::<IsShieldVisible>(),
                    Flash::Drop => player.remove::<(Shield, IsShieldVisible)>(),
                };
            }
            for (entity, mut explosion) in self.explosions.iter_mut(world) {
                explosion.age += 1.;
                if explosion.age >= explosion.duration {
                    doomed.push(entity);
                }
            }
            for entity in doomed.drain(..) {
                world.despawn(entity);
            }

            *frames = (*frames + 1) & 0xffff;
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &enemy in &self.state.enemies {
                let Some(transform) = self.world.get::<Transform>(enemy) else {
                    continue;
                };
                sum += transform.position[0]
                    + transform.position[1] * 2.
                    + transform.quaternion[2] * 3.;
            }
            vec![sum]
        }

        fn check(&mut self) {
            let State {
                count,
                enemies,
                killed,
                ..
            } = &self.state;
            let world = &mut self.world;
            // A bullet lives 16 frames when it hits and 32 when it misses.
            let bullets = world.query::<&Bullet>().iter(world).count();
            assert_eq!(bullets, count / 256 * 15 + count / 256 * 31);
            let explosions = world.query::<&Explosion>().iter(world).count();
            assert_eq!(explosions, count / 256 * 29);
            let alive = world
                .query_filtered::<(), With<IsEnemy>>()
                .iter(world)
                .count();
            assert_eq!(alive, enemies.len() - killed.len());
            let targeting = world
                .query_filtered::<(), (With<IsEnemy>, With<Targeting>)>()
                .iter(world)
                .count();
            assert_eq!(targeting, enemies.len() - killed.len());
            // A shield shows in every other four frames of its life.
            let players =
                world.query_filtered::<(Option<&Shield>, Has<IsShieldVisible>), With<IsPlayer>>();
            for (shield, visible) in { players }.iter(world) {
                assert_eq!(
                    visible,
                    shield.is_some_and(|shield| shield.age as i32 & 4 != 0)
                );
            }
            assert!(self.checksum()[0].is_finite());
        }
    }
}

mod flecs {
    use crate::harness::{cos, sin, spawn};
    use crate::{Flash, State};
    use flecs_ecs::prelude::*;

    /// The clock of the app, which lives on the world.
    #[derive(Component)]
    struct Time {
        delta: f64,
    }

    #[derive(Component, Clone)]
    struct Transform {
        position: [f64; 3],
        quaternion: [f64; 4],
    }
    impl Default for Transform {
        fn default() -> Self {
            Self {
                position: [0.; 3],
                quaternion: [0., 0., 0., 1.],
            }
        }
    }
    #[derive(Component)]
    struct Movement {
        velocity: [f64; 3],
        force: [f64; 3],
        thrust: f64,
        max_speed: f64,
        damping: f64,
    }
    impl Default for Movement {
        fn default() -> Self {
            Self {
                velocity: [0.; 3],
                force: [0.; 3],
                thrust: 1.,
                max_speed: 10.,
                damping: 0.9,
            }
        }
    }
    #[derive(Component)]
    struct AutoRotate {
        speed: f64,
        angle: f64,
    }

    #[derive(Component)]
    struct IsPlayer;
    #[derive(Component)]
    struct Gun {
        cooldown: f64,
    }
    #[derive(Component)]
    struct Shield {
        duration: f64,
        age: f64,
    }
    /// No walk asks for it, so it stays out of the tables.
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct IsShieldVisible;

    #[derive(Component)]
    struct IsEnemy;
    #[derive(Component)]
    struct Avoidance {
        range: f64,
    }
    #[derive(Component)]
    struct Targeting;

    #[derive(Component)]
    struct Bullet {
        speed: f64,
        direction: [f64; 3],
        age: f64,
        mark: f64,
    }
    #[derive(Component)]
    struct FiredBy;

    #[derive(Component)]
    struct IsDying;
    #[derive(Component)]
    struct Explosion {
        duration: f64,
        age: f64,
        count: f64,
    }

    pub struct Sim {
        state: State<Entity>,
        chase: Query<(&'static Transform, &'static Time, &'static mut Movement)>,
        avoid: Query<(
            &'static Avoidance,
            &'static Transform,
            &'static Time,
            &'static mut Movement,
        )>,
        advance: Query<(&'static mut Transform, &'static mut Movement, &'static Time)>,
        spin: Query<(
            &'static mut Transform,
            &'static mut AutoRotate,
            &'static Time,
        )>,
        bullets: Query<(&'static mut Bullet, &'static mut Transform)>,
        casualties: Query<&'static Transform>,
        dying: Query<()>,
        shields: Query<&'static mut Shield>,
        explosions: Query<&'static mut Explosion>,
        // Structural changes a walk asks for, applied after it.
        doomed: Vec<Entity>,
        /// The entities the bullets change, each with whether it starts to die or is destroyed.
        struck: Vec<(Entity, bool)>,
        blasts: Vec<[f64; 3]>,
        flashes: Vec<(Entity, Flash)>,
        world: World,
    }

    fn spawn_enemy(world: &World, players: &[Entity], slot: usize) -> Entity {
        let (max_speed, position) = crate::enemy_of(slot);
        let enemy = spawn!(
            world,
            [IsEnemy],
            Avoidance { range: 1.5 },
            AutoRotate {
                speed: 1.,
                angle: 0.,
            },
            Movement {
                thrust: 0.5,
                damping: 0.98,
                max_speed,
                ..Default::default()
            },
            Transform {
                position,
                ..Default::default()
            }
        );
        world
            .entity_from_id(enemy)
            .add((Targeting, players[slot % players.len()]))
            .id()
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let world = World::new();
            world.component::<Time>().add_trait::<flecs::Singleton>();
            world.set(Time { delta: 1. / 60. });
            world
                .component::<Targeting>()
                .add_trait::<flecs::Exclusive>();
            // The first change of this component is a removal from a player that never had it. Flecs
            // would then take every later removal for one that changes nothing, unless an entity has
            // held the component before.
            world.entity().add(IsShieldVisible::id()).destruct();
            // A bullet is fired by one player and is deleted with it.
            world
                .component::<FiredBy>()
                .add_trait::<flecs::Exclusive>()
                .add_trait::<(flecs::OnDeleteTarget, flecs::Delete)>();
            let players: Vec<Entity> = (0..count / 64)
                .map(|i| {
                    spawn!(
                        world,
                        [IsPlayer],
                        Gun {
                            cooldown: (i & 1) as f64,
                        },
                        Transform {
                            position: [i as f64 * 8., 0., 0.],
                            ..Default::default()
                        },
                        Movement {
                            velocity: [0.25, 0.125, 0.],
                            max_speed: 50.,
                            damping: 0.99,
                            thrust: 2.,
                            ..Default::default()
                        }
                    )
                })
                .collect();
            let enemies = (0..count / 2)
                .map(|slot| spawn_enemy(&world, &players, slot))
                .collect();
            Self {
                chase: world
                    .query()
                    .with(IsEnemy::id())
                    .with((Targeting::id(), flecs::Wildcard::id()))
                    .set_cached()
                    .build(),
                avoid: world.query().set_cached().build(),
                advance: world.query().set_cached().build(),
                spin: world.query().set_cached().build(),
                bullets: world.query().set_cached().build(),
                casualties: world
                    .query()
                    .with(IsDying::id())
                    .with(IsEnemy::id())
                    .set_cached()
                    .build(),
                dying: world.query().with(IsDying::id()).set_cached().build(),
                shields: world.query().set_cached().build(),
                explosions: world.query().set_cached().build(),
                doomed: Vec::new(),
                struck: Vec::new(),
                blasts: Vec::new(),
                flashes: Vec::new(),
                state: State::new(count, players, enemies),
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                state,
                doomed,
                struck,
                blasts,
                flashes,
                ..
            } = self;
            let State {
                players,
                enemies,
                slot_of,
                frames,
                shots,
                killed,
                ..
            } = state;

            // Refill the enemies that died last frame.
            for slot in killed.drain(..) {
                slot_of.remove(&enemies[slot]);
                enemies[slot] = spawn_enemy(world, players, slot);
                slot_of.insert(enemies[slot], slot);
            }

            // Chase. Enemies with one target share a table, so the target is read once for each.
            self.chase.run(|mut it| {
                while it.next() {
                    let targeting = it.pair(4);
                    let target = targeting.second_id();
                    let [x, y, _] = target.cloned::<&Transform>().position;
                    let transform = it.field::<Transform>(0);
                    let delta = it.field::<Time>(1)[0].delta;
                    let mut movement = it.field_mut::<Movement>(2);
                    for row in it.iter() {
                        let movement = &mut movement[row];
                        let dx = x - transform[row].position[0];
                        let dy = y - transform[row].position[1];
                        let reach =
                            (movement.thrust * delta * 60.) / ((dx * dx + dy * dy).sqrt() + 1.);
                        movement.velocity[0] = movement.velocity[0] * movement.damping + dx * reach;
                        movement.velocity[1] = movement.velocity[1] * movement.damping + dy * reach;
                    }
                }
            });

            // Avoid. A neighbor that holds no Avoidance is passed over. The refill leaves none dead.
            let mask = enemies.len() - 1;
            self.avoid
                .each_entity(|enemy, (avoidance, transform, time, movement)| {
                    let slot = slot_of[&enemy.id()];
                    let mut x = 0.;
                    let mut y = 0.;
                    for i in 1..=3 {
                        let neighbor = world.entity_from_id(enemies[(slot + i) & mask]);
                        if !neighbor.has(Avoidance::id()) {
                            continue;
                        }
                        let other = neighbor.cloned::<&Transform>().position;
                        x += other[0] - transform.position[0];
                        y += other[1] - transform.position[1];
                    }
                    let push = (avoidance.range * time.delta * 60.) / ((x * x + y * y).sqrt() + 1.);
                    movement.velocity[0] -= x * push;
                    movement.velocity[1] -= y * push;
                });

            // Fire, in the order of the players.
            for &player in players.iter() {
                let player = world.entity_from_id(player);
                let cooldown = player.get::<&mut Gun>(|gun| {
                    let cooldown = gun.cooldown;
                    gun.cooldown = if cooldown == 0. { 1. } else { 0. };
                    cooldown
                });
                if cooldown != 0. {
                    continue;
                }
                let mark = crate::next_mark(shots, enemies.len());
                let transform = player.cloned::<&Transform>();
                let bullet = Bullet {
                    speed: 1.,
                    direction: [0., 1., 0.],
                    age: 0.,
                    mark,
                };
                let bullet = spawn!(world, transform, bullet);
                world.entity_from_id(bullet).add((FiredBy, player));
            }

            // Move
            self.advance.each(|(transform, movement, time)| {
                let x = movement.velocity[0];
                let y = movement.velocity[1];
                let speed = (x * x + y * y).sqrt();
                let scale = if speed > movement.max_speed {
                    movement.max_speed / speed
                } else {
                    1.
                };
                movement.velocity[0] = x * scale + movement.force[0];
                movement.velocity[1] = y * scale + movement.force[1];
                movement.force[0] *= 0.95;
                movement.force[1] *= 0.95;
                transform.position[0] += movement.velocity[0] * time.delta;
                transform.position[1] += movement.velocity[1] * time.delta;
            });
            self.spin.each(|(transform, spin, time)| {
                spin.angle += spin.speed * time.delta;
                transform.quaternion[2] = sin(spin.angle / 2.);
                transform.quaternion[3] = cos(spin.angle / 2.);
            });

            // Fight
            self.bullets.each_entity(|entity, (bullet, transform)| {
                transform.position[0] += bullet.direction[0] * bullet.speed;
                transform.position[1] += bullet.direction[1] * bullet.speed;
                bullet.age += 1.;
                if bullet.age == 32. {
                    struck.push((entity.id(), false));
                } else if bullet.age == 16. && bullet.mark >= 0. {
                    let slot = bullet.mark as usize;
                    world
                        .entity_from_id(enemies[slot])
                        .get::<&mut Movement>(|movement| {
                            let force = movement.force;
                            movement.force = [force[0] + 1., force[1], force[2]];
                        });
                    struck.push((enemies[slot], true));
                    struck.push((entity.id(), true));
                    killed.push(slot);
                }
            });
            for (entity, dying) in struck.drain(..) {
                let entity = world.entity_from_id(entity);
                if dying {
                    entity.add(IsDying);
                } else {
                    entity.destruct();
                }
            }
            self.casualties
                .each(|transform| blasts.push(transform.position));
            for position in blasts.drain(..) {
                spawn!(
                    world,
                    Explosion {
                        duration: 30.,
                        age: 0.,
                        count: 12.
                    },
                    Transform {
                        position,
                        ..Default::default()
                    },
                );
            }
            // Deleting by id would drop the emptied tables, which the next frame fills again.
            self.dying.each_entity(|entity, _| doomed.push(entity.id()));
            for entity in doomed.drain(..) {
                world.entity_from_id(entity).destruct();
            }

            // Expire
            if let Some(index) = crate::shielded(*frames, players.len()) {
                let player = world.entity_from_id(players[index]);
                if player
                    .try_get::<&mut Shield>(|shield| shield.age = 0.)
                    .is_none()
                {
                    player.set(Shield {
                        duration: 16.,
                        age: 0.,
                    });
                }
            }
            self.shields.each_entity(|player, shield| {
                shield.age += 1.;
                let flash = if shield.age >= shield.duration {
                    Flash::Drop
                } else if shield.age as i32 & 4 != 0 {
                    Flash::Show
                } else {
                    Flash::Hide
                };
                flashes.push((player.id(), flash));
            });
            for (player, flash) in flashes.drain(..) {
                let player = world.entity_from_id(player);
                match flash {
                    Flash::Show => player.add(IsShieldVisible),
                    Flash::Hide => player.remove(IsShieldVisible::id()),
                    Flash::Drop => player.remove(Shield::id()).remove(IsShieldVisible::id()),
                };
            }
            self.explosions.each_entity(|entity, explosion| {
                explosion.age += 1.;
                if explosion.age >= explosion.duration {
                    doomed.push(entity.id());
                }
            });
            for entity in doomed.drain(..) {
                world.entity_from_id(entity).destruct();
            }

            *frames = (*frames + 1) & 0xffff;
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &enemy in &self.state.enemies {
                let enemy = self.world.entity_from_id(enemy);
                if !enemy.is_alive() {
                    continue;
                }
                sum += enemy.get::<&Transform>(|transform| {
                    transform.position[0]
                        + transform.position[1] * 2.
                        + transform.quaternion[2] * 3.
                });
            }
            vec![sum]
        }

        fn check(&mut self) {
            let State {
                count,
                enemies,
                killed,
                ..
            } = &self.state;
            let world = &self.world;
            // A bullet lives 16 frames when it hits and 32 when it misses.
            assert_eq!(
                world.count(Bullet::id()) as usize,
                count / 256 * 15 + count / 256 * 31
            );
            assert_eq!(world.count(Explosion::id()) as usize, count / 256 * 29);
            assert_eq!(
                world.count(IsEnemy::id()) as usize,
                enemies.len() - killed.len()
            );
            let targeting = world
                .query::<()>()
                .with(IsEnemy::id())
                .with((Targeting::id(), flecs::Wildcard::id()))
                .build()
                .count();
            assert_eq!(targeting as usize, enemies.len() - killed.len());
            // A shield shows in every other four frames of its life.
            for &player in &self.state.players {
                let player = world.entity_from_id(player);
                let shows = player.try_get::<&Shield>(|shield| shield.age as i32 & 4 != 0);
                assert_eq!(player.has(IsShieldVisible::id()), shows.unwrap_or(false));
            }
            assert!(self.checksum()[0].is_finite());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
