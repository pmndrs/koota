use crate::{Membership, Scenario, hash};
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

#[derive(Component)]
struct Crate(#[allow(dead_code)] f64);
#[derive(Component)]
struct Door(#[allow(dead_code)] f64);
#[derive(Component)]
struct Lamp(#[allow(dead_code)] f64);
#[derive(Component)]
struct Barrel(#[allow(dead_code)] f64);
#[derive(Component)]
struct Wood(#[allow(dead_code)] f64);
#[derive(Component)]
struct Stone(#[allow(dead_code)] f64);
#[derive(Component)]
struct Iron(#[allow(dead_code)] f64);

struct BevyMovement {
    world: World,
    entities: Vec<Entity>,
    accelerate: QueryState<(&'static Position, &'static mut Velocity)>,
    moving: QueryState<(&'static mut Position, &'static Velocity)>,
    sync: QueryState<(&'static Position, &'static mut Transform)>,
}

pub fn create(count: usize, kinds: usize, _: Membership) -> Box<dyn Scenario> {
    let mut world = World::new();
    let entities = (0..count)
        .map(|i| {
            let mut entity = world.spawn((
                Position {
                    x: i as f64 + 0.5,
                    y: 0.25,
                },
                Velocity { x: 0.5, y: 0.5 },
                Transform {
                    x: 0.5,
                    y: 0.5,
                    scale: 1.5,
                },
            ));
            let kind = hash(i, 0x85ebca6b) % kinds;
            match kind % 4 {
                0 => entity.insert(Crate(1.0)),
                1 => entity.insert(Door(2.0)),
                2 => entity.insert(Lamp(3.0)),
                _ => entity.insert(Barrel(4.0)),
            };
            match kind / 4 {
                0 => entity.insert(Wood(1.0)),
                1 => entity.insert(Stone(2.0)),
                _ => entity.insert(Iron(3.0)),
            };
            entity.id()
        })
        .collect();
    Box::new(BevyMovement {
        accelerate: world.query(),
        moving: world.query(),
        sync: world.query(),
        world,
        entities,
    })
}

impl Scenario for BevyMovement {
    fn run(&mut self, part: usize) {
        match part {
            0 => (1..4).for_each(|part| self.run(part)),
            1 => {
                for (position, mut velocity) in self.accelerate.iter_mut(&mut self.world) {
                    velocity.x -= position.x * 0.0625;
                    velocity.y -= position.y * 0.0625;
                }
            }
            2 => {
                for (mut position, velocity) in self.moving.iter_mut(&mut self.world) {
                    position.x += velocity.x;
                    position.y += velocity.y;
                }
            }
            _ => {
                for (position, mut transform) in self.sync.iter_mut(&mut self.world) {
                    transform.x = position.x * transform.scale;
                    transform.y = position.y * transform.scale;
                }
            }
        }
    }

    fn checksum(&mut self) -> f64 {
        let mut sum = 0.0;
        for &entity in &self.entities {
            let position = self.world.get::<Position>(entity).unwrap();
            let transform = self.world.get::<Transform>(entity).unwrap();
            sum += position.x + position.y * 2.0 + transform.x * 3.0 + transform.y * 4.0;
        }
        sum
    }

    fn tables(&mut self) -> usize {
        crate::count_archetypes(&self.world, &self.entities)
    }
}
