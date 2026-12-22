use crate::{Membership, Scenario, hash};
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
#[derive(Component)]
struct Global {
    x: f64,
    y: f64,
}

#[derive(Component)]
struct Head(#[allow(dead_code)] f64);
#[derive(Component)]
struct Body(#[allow(dead_code)] f64);
#[derive(Component)]
struct Arm(#[allow(dead_code)] f64);
#[derive(Component)]
struct Leg(#[allow(dead_code)] f64);
#[derive(Component)]
struct Cloth(#[allow(dead_code)] f64);
#[derive(Component)]
struct Leather(#[allow(dead_code)] f64);
#[derive(Component)]
struct Metal(#[allow(dead_code)] f64);

#[derive(Component)]
#[relationship(relationship_target = Parts)]
struct PartOf(Entity);
#[derive(Component)]
#[relationship_target(relationship = PartOf)]
struct Parts(Vec<Entity>);

#[derive(Component)]
struct Part(Entity);

type Follow<S> = SystemState<(
    Query<'static, 'static, (&'static Local, &'static mut Global, &'static S)>,
    Query<'static, 'static, &'static Place>,
)>;

struct BevyActorParts {
    world: World,
    by_relation: bool,
    actors: Vec<Entity>,
    parts: Vec<Entity>,
    moving: QueryState<(&'static mut Place, &'static mut Velocity)>,
    follow: Follow<PartOf>,
    follow_by_field: Follow<Part>,
    fit: SystemState<(
        Query<'static, 'static, (&'static Place, &'static Parts, &'static mut Bounds)>,
        Query<'static, 'static, &'static Global>,
    )>,
    reset: QueryState<(&'static Place, &'static mut Bounds)>,
    fit_by_field: SystemState<(
        Query<'static, 'static, (&'static Global, &'static Part)>,
        Query<'static, 'static, &'static mut Bounds>,
    )>,
}

pub fn create(count: usize, kinds: usize, membership: Membership) -> Box<dyn Scenario> {
    let by_relation = membership != Membership::Field;
    let mut world = World::new();
    let actors: Vec<Entity> = (0..count / 8)
        .map(|i| {
            let place = Place {
                x: i as f64 + 0.5,
                y: 0.25,
                scale: 1.5,
            };
            let velocity = Velocity { x: 0.5, y: 0.5 };
            world
                .spawn((place, velocity, Bounds { x: 0.5, y: 0.5 }))
                .id()
        })
        .collect();
    let parts = (0..actors.len() * 7)
        .map(|i| {
            let local = Local {
                x: (i % 5) as f64 + 0.5,
                y: (i % 3) as f64 + 0.25,
            };
            let mut part = world.spawn((local, Global { x: 0.5, y: 0.5 }));
            let kind = hash(i, 0x85ebca6b) % kinds;
            match kind % 4 {
                0 => part.insert(Head(1.0)),
                1 => part.insert(Body(2.0)),
                2 => part.insert(Arm(3.0)),
                _ => part.insert(Leg(4.0)),
            };
            match kind / 4 {
                0 => part.insert(Cloth(1.0)),
                1 => part.insert(Leather(2.0)),
                _ => part.insert(Metal(3.0)),
            };
            let actor = actors[i % actors.len()];
            if by_relation {
                part.insert(PartOf(actor));
            } else {
                part.insert(Part(actor));
            }
            part.id()
        })
        .collect();
    Box::new(BevyActorParts {
        moving: world.query(),
        follow: SystemState::new(&mut world),
        follow_by_field: SystemState::new(&mut world),
        fit: SystemState::new(&mut world),
        reset: world.query(),
        fit_by_field: SystemState::new(&mut world),
        world,
        by_relation,
        actors,
        parts,
    })
}

fn place_part(local: &Local, part: &mut Global, place: &Place) {
    part.x = place.x + local.x * place.scale;
    part.y = place.y + local.y * place.scale;
}

fn grow(bounds: &mut Bounds, part: &Global) {
    if part.x > bounds.x {
        bounds.x = part.x;
    }
    if part.y > bounds.y {
        bounds.y = part.y;
    }
}

impl BevyActorParts {
    fn follow(&mut self) {
        if self.by_relation {
            let (mut parts, places) = self.follow.get_mut(&mut self.world).unwrap();
            for (local, mut global, actor) in &mut parts {
                place_part(local, &mut global, places.get(actor.0).unwrap());
            }
        } else {
            let (mut parts, places) = self.follow_by_field.get_mut(&mut self.world).unwrap();
            for (local, mut global, actor) in &mut parts {
                place_part(local, &mut global, places.get(actor.0).unwrap());
            }
        }
    }

    fn fit(&mut self) {
        if self.by_relation {
            let (mut actors, globals) = self.fit.get_mut(&mut self.world).unwrap();
            for (place, parts, mut bounds) in &mut actors {
                *bounds = Bounds {
                    x: place.x,
                    y: place.y,
                };
                for global in globals.iter_many(parts.iter()).flatten() {
                    grow(&mut bounds, global);
                }
            }
        } else {
            for (place, mut bounds) in self.reset.iter_mut(&mut self.world) {
                *bounds = Bounds {
                    x: place.x,
                    y: place.y,
                };
            }
            let (parts, mut bounds) = self.fit_by_field.get_mut(&mut self.world).unwrap();
            for (global, actor) in &parts {
                grow(&mut bounds.get_mut(actor.0).unwrap(), global);
            }
        }
    }
}

impl Scenario for BevyActorParts {
    fn run(&mut self, part: usize) {
        match part {
            0 => (1..4).for_each(|part| self.run(part)),
            1 => {
                for (mut place, mut velocity) in self.moving.iter_mut(&mut self.world) {
                    velocity.x -= place.x * 0.0625;
                    velocity.y -= place.y * 0.0625;
                    place.x += velocity.x;
                    place.y += velocity.y;
                }
            }
            2 => self.follow(),
            _ => self.fit(),
        }
    }

    fn checksum(&mut self) -> f64 {
        let mut sum = 0.0;
        for &actor in &self.actors {
            let bounds = self.world.get::<Bounds>(actor).unwrap();
            sum += bounds.x + bounds.y * 2.0;
        }
        for &part in &self.parts {
            let global = self.world.get::<Global>(part).unwrap();
            sum += global.x * 3.0 + global.y * 4.0;
        }
        sum
    }

    fn tables(&mut self) -> usize {
        crate::count_archetypes(&self.world, &self.parts)
    }
}
