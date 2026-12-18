use koota::prelude::*;

use crate::math::rotate_up;
use crate::traits::{Bullet, FiredBy, IsPlayer, Keyboard, Shooting, Time, Transform};

const SHOOT_COOLDOWN: f32 = 0.15; // seconds

#[system]
pub fn handle_shooting(
    mut players: Query<(Entity, &Transform), With<IsPlayer>>,
    keyboard: &Keyboard,
    shooting: &mut Shooting,
    time: &Time,
    mut commands: Commands,
) {
    // Update cooldown
    if shooting.cooldown > 0.0 {
        shooting.cooldown -= time.delta;
    }

    // Check for shooting input
    if keyboard.fire == 0 || shooting.cooldown > 0.0 {
        return;
    }

    players.each(|(player, transform)| {
        commands.spawn((
            Transform {
                position: transform.position,
                quaternion: transform.quaternion,
                ..Transform::default()
            },
            // A bullet flies the way the player faces.
            Bullet {
                direction: rotate_up(transform.quaternion),
                ..Bullet::default()
            },
            FiredBy { entity: player },
        ));
        shooting.cooldown = SHOOT_COOLDOWN;
    });
}
