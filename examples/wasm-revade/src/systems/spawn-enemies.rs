use koota::prelude::*;

use crate::random::between;
use crate::traits::{
    AutoRotate, Avoidance, EnemySpawner, IsEnemy, IsPlayer, Movement, Rng, Target, Time, Transform,
};

#[system]
pub fn spawn_enemies(
    enemies: Query<Entity, With<IsEnemy>>,
    mut players: Query<Entity, With<IsPlayer>>,
    spawner: &mut EnemySpawner,
    rng: &mut Rng,
    time: &Time,
    mut commands: Commands,
) {
    if enemies.len() >= spawner.max as usize {
        return;
    }

    spawner.accumulated_time += time.delta;
    if spawner.accumulated_time < spawner.interval {
        return;
    }
    spawner.accumulated_time -= spawner.interval;

    let movement = Movement {
        thrust: 0.5,
        damping: 0.98,
        max_speed: between(rng, 5.0, 10.0),
        ..Movement::default()
    };
    let transform = Transform {
        position: [between(rng, -50.0, 50.0), between(rng, -50.0, 50.0), 0.0],
        ..Transform::default()
    };
    let (rotate, avoid) = (AutoRotate::default(), Avoidance::default());

    // An enemy chases the player when there is one.
    let mut player = None;
    players.each(|entity| player = Some(entity));
    match player {
        Some(entity) => commands.spawn((
            IsEnemy,
            movement,
            transform,
            rotate,
            avoid,
            Target { entity },
        )),
        None => commands.spawn((IsEnemy, movement, transform, rotate, avoid)),
    }
}
