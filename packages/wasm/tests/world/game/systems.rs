use koota::prelude::*;

use super::traits::{Clock, Counter, Frozen, Health, Lamp, Position, Transform, Velocity};

#[system]
pub fn integrate(mut bodies: Query<(&mut Position, &Velocity), Not<Frozen>>, clock: &Clock) {
    bodies.each(|(position, velocity)| {
        position.x += velocity.x * clock.delta;
        position.y += velocity.y * clock.delta;
    });
}

#[system]
pub fn tick(clock: &mut Clock) {
    clock.ticks += 1;
}

#[system]
pub fn damage(mut living: Query<&mut Health>) {
    living.each(|health| health.value -= 10);
}

#[system]
pub fn bury(mut living: Query<(Entity, &Health)>, mut commands: Commands) {
    living.each(|(entity, health)| {
        if health.value <= 0 {
            commands.destroy(entity);
        }
    });
}

#[system]
pub fn lift(mut transforms: Query<&mut Transform>) {
    for mut table in transforms.tables() {
        let count = table.len();
        let transform = table.columns();
        for row in 0..count {
            transform.position[row][1] += 1.0;
            transform.scale[row] *= 2.0;
        }
    }
}

#[system]
pub fn explode(clock: &Clock) {
    if clock.ticks > 0 {
        panic!("ticks must stay zero");
    }
}

#[system]
pub fn overrun(mut bodies: Query<&mut Position>, clock: &Clock) {
    for mut table in bodies.tables() {
        let position = table.columns();
        position.x[clock.ticks as usize] = 1.0;
    }
}

#[system]
pub fn noop() {}

#[system]
pub fn count(mut counters: Query<&mut Counter>) {
    counters.each(|counter| counter.total += counter.step_size as u64);
}

#[system]
pub fn freeze(mut bodies: Query<(Entity, &Position), Not<Frozen>>, mut commands: Commands) {
    bodies.each(|(entity, position)| {
        if position.x > 10.0 {
            commands.add::<Frozen>(entity);
        }
    });
}

#[system]
pub fn thaw(mut bodies: Query<Entity, With<Frozen>>, mut commands: Commands) {
    bodies.each(|entity| commands.remove::<Frozen>(entity));
}

use koota::spatial::Grid;

use super::traits::{Engine, Leader, Link};

#[system]
pub fn arm(mut bodies: Query<(Entity, &Position), Not<Engine>>, mut commands: Commands) {
    bodies.each(|(entity, position)| {
        commands.insert(
            entity,
            Engine {
                speed: position.x,
                gear: 4,
                ..Engine::default()
            },
        );
    });
}

#[system]
pub fn split(mut bodies: Query<(Entity, &Position), With<Frozen>>, mut commands: Commands) {
    bodies.each(|(entity, position)| {
        commands.spawn((
            Position {
                x: position.x + 1.0,
                y: position.y,
            },
            Velocity { x: 0.5, y: 0.0 },
            Link { target: entity },
        ));
        commands.spawn(Frozen);
    });
}

#[system]
pub fn follow(
    mut followers: Query<(&mut Position, &Leader), Not<Frozen>>,
    mut leaders: Lookup<(&Position, &mut Health), With<Frozen>>,
) {
    followers.each(|(position, leader)| {
        if let Some((target, _)) = leaders.get(leader.entity) {
            position.x = target.x;
            position.y = target.y;
        }
        leaders.update(leader.entity, |(_, health)| health.value += 1);
    });
}

#[derive(Scratch)]
pub struct Space {
    pub grid: Grid<512, 64>,
    pub builds: u32,
}

#[system]
pub fn index(mut bodies: Query<(Entity, &Position)>, mut space: Shared<Space>) {
    space.grid.clear(10.0);
    bodies.each(|(entity, position)| {
        space.grid.insert(entity, position.x, position.y, 0.0);
    });
    space.grid.build();
    space.builds += 1;
}

#[system]
pub fn crowd(mut bodies: Query<(&Position, &mut Health)>, space: Shared<Space>) {
    bodies.each(|(position, health)| {
        let mut neighbors = 0;
        space.grid.near(position.x, position.y, 5.0, |point| {
            let dx = point.x - position.x;
            let dy = point.y - position.y;
            if dx * dx + dy * dy <= 25.0 {
                neighbors += 1;
            }
        });
        // Every body finds itself, and the builds counter shows the block is shared.
        health.value = (neighbors - 1) * 100 + space.builds as i32;
    });
}

#[system]
pub fn toggle(mut lamps: Query<&mut Lamp>) {
    lamps.each(|lamp| {
        if lamp.wired && lamp.fuses[1] {
            lamp.lit = !lamp.lit;
            lamp.flips += 1;
        }
    });
}
