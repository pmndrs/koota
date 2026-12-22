use super::{Roster, Squads};
use crate::Membership;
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
struct Health(f64);

#[derive(Component)]
struct Rifle(#[allow(dead_code)] f64);
#[derive(Component)]
struct Medic(#[allow(dead_code)] f64);
#[derive(Component)]
struct Scout(#[allow(dead_code)] f64);
#[derive(Component)]
struct Engineer(#[allow(dead_code)] f64);
#[derive(Component)]
struct Light(#[allow(dead_code)] f64);
#[derive(Component)]
struct Medium(#[allow(dead_code)] f64);
#[derive(Component)]
struct Heavy(#[allow(dead_code)] f64);

#[derive(Component)]
struct Rally {
    x: f64,
    y: f64,
}
#[derive(Component)]
struct Supply(f64);

#[derive(Component)]
#[relationship(relationship_target = Members)]
struct MemberOf(Entity);
#[derive(Component)]
#[relationship_target(relationship = MemberOf)]
struct Members(Vec<Entity>);

#[derive(Component)]
struct Squad(Entity);

type Steer<S> = SystemState<(
    Query<'static, 'static, (&'static Position, &'static mut Velocity, &'static S)>,
    Query<'static, 'static, &'static Rally>,
)>;

struct BevySquads {
    world: World,
    roster: Roster,
    by_relation: bool,
    squads: Vec<Entity>,
    units: Vec<Entity>,
    rallies: QueryState<&'static mut Rally>,
    moving: QueryState<(&'static mut Position, &'static Velocity)>,
    steer: Steer<MemberOf>,
    steer_by_field: Steer<Squad>,
    resupply: SystemState<(
        Query<'static, 'static, (&'static Members, &'static Supply)>,
        Query<'static, 'static, &'static mut Health>,
    )>,
    resupply_by_field: SystemState<(
        Query<'static, 'static, (&'static mut Health, &'static Squad)>,
        Query<'static, 'static, &'static Supply>,
    )>,
}

pub fn create(roster: Roster, kinds: usize, membership: Membership) -> Box<dyn Squads> {
    let by_relation = membership != Membership::Field;
    let mut world = World::new();
    let squads: Vec<Entity> = (0..roster.count / 16)
        .map(|i| {
            let i = i as f64;
            world
                .spawn((
                    Rally {
                        x: i + 0.5,
                        y: i * 0.5 + 0.25,
                    },
                    Supply(i + 0.5),
                ))
                .id()
        })
        .collect();
    let units = (0..roster.count)
        .map(|i| {
            let kind = roster.kind(i, kinds);
            let squad = squads[roster.squad_of[i]];
            let mut unit = world.spawn((
                Position {
                    x: i as f64 + 0.5,
                    y: 0.25,
                },
                Velocity { x: 0.5, y: 0.5 },
                Health(100.5),
            ));
            match kind % 4 {
                0 => unit.insert(Rifle(30.0)),
                1 => unit.insert(Medic(5.0)),
                2 => unit.insert(Scout(8.0)),
                _ => unit.insert(Engineer(3.0)),
            };
            match kind / 4 {
                0 => unit.insert(Light(1.0)),
                1 => unit.insert(Medium(2.0)),
                _ => unit.insert(Heavy(3.0)),
            };
            if by_relation {
                unit.insert(MemberOf(squad));
            } else {
                unit.insert(Squad(squad));
            }
            unit.id()
        })
        .collect();
    Box::new(BevySquads {
        rallies: world.query(),
        moving: world.query(),
        steer: SystemState::new(&mut world),
        steer_by_field: SystemState::new(&mut world),
        resupply: SystemState::new(&mut world),
        resupply_by_field: SystemState::new(&mut world),
        world,
        roster,
        by_relation,
        squads,
        units,
    })
}

fn steer_to(position: &Position, velocity: &mut Velocity, rally: &Rally) {
    velocity.x = (rally.x - position.x) * 0.125;
    velocity.y = (rally.y - position.y) * 0.125;
}

impl Squads for BevySquads {
    fn transfer(&mut self) {
        let Self {
            world,
            roster,
            by_relation,
            squads,
            units,
            ..
        } = self;
        roster.transfers(|unit, squad| {
            if *by_relation {
                world
                    .entity_mut(units[unit])
                    .insert(MemberOf(squads[squad]));
            } else {
                world.get_mut::<Squad>(units[unit]).unwrap().0 = squads[squad];
            }
        });
    }

    fn advance(&mut self) {
        for mut rally in self.rallies.iter_mut(&mut self.world) {
            rally.x += 1.0;
            rally.y += 0.5;
        }
    }

    fn steer(&mut self) {
        if self.by_relation {
            let (mut units, rallies) = self.steer.get_mut(&mut self.world).unwrap();
            for (position, mut velocity, squad) in &mut units {
                steer_to(position, &mut velocity, rallies.get(squad.0).unwrap());
            }
        } else {
            let (mut units, rallies) = self.steer_by_field.get_mut(&mut self.world).unwrap();
            for (position, mut velocity, squad) in &mut units {
                steer_to(position, &mut velocity, rallies.get(squad.0).unwrap());
            }
        }
    }

    fn movement(&mut self) {
        for (mut position, velocity) in self.moving.iter_mut(&mut self.world) {
            position.x += velocity.x;
            position.y += velocity.y;
        }
    }

    fn resupply(&mut self) {
        if self.by_relation {
            let (squads, mut healths) = self.resupply.get_mut(&mut self.world).unwrap();
            for (members, supply) in &squads {
                let mut members = healths.iter_many_mut(members.iter());
                while let Some(Ok(mut health)) = members.fetch_next() {
                    health.0 = health.0 * 0.5 + supply.0;
                }
            }
        } else {
            let (mut units, supplies) = self.resupply_by_field.get_mut(&mut self.world).unwrap();
            for (mut health, squad) in &mut units {
                health.0 = health.0 * 0.5 + supplies.get(squad.0).unwrap().0;
            }
        }
    }

    fn unit(&mut self, index: usize) -> (f64, f64, f64) {
        let unit = self.world.entity(self.units[index]);
        let position = unit.get::<Position>().unwrap();
        (position.x, position.y, unit.get::<Health>().unwrap().0)
    }

    fn tables(&mut self) -> usize {
        let mut tables: Vec<_> = (self.units.iter())
            .map(|&unit| self.world.entity(unit).archetype().id())
            .collect();
        tables.sort();
        tables.dedup();
        tables.len()
    }
}
