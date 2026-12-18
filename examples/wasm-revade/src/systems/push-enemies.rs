use koota::prelude::*;

use crate::math::{add, length, normalize, scale};
use crate::space::Space;
use crate::traits::{IsEnemy, IsPlayer, Movement, ShieldVisibility, Transform};

const COLLISION_RADIUS: f32 = 2.0;
const PUSH_STRENGTH: f32 = 0.1;

#[system]
pub fn push_enemies(
    mut players: Query<(Entity, &Transform, &Movement), With<IsPlayer>>,
    mut enemies: Lookup<&mut Movement, (With<IsEnemy>, Not<IsPlayer>)>,
    space: Shared<Space>,
    mut commands: Commands,
) {
    players.each(|(player, transform, movement)| {
        let [x, y, _] = transform.position;
        let push = length(movement.velocity) * PUSH_STRENGTH;
        let mut collided = false;

        // Get nearby enemies and keep the ones within collision range
        space.enemies.near(x, y, COLLISION_RADIUS, |point| {
            let away = [point.x - x, point.y - y, 0.0];
            if length(away) > COLLISION_RADIUS {
                return;
            }
            collided = true;

            // Apply push force to the enemy, away from the player
            let force = scale(normalize(away), push);
            enemies.update(point.entity, |enemy| enemy.force = add(enemy.force, force));
        });

        // Show the shield, or start its time over if it is already up
        if collided {
            commands.insert(player, ShieldVisibility::default());
        }
    });
}
