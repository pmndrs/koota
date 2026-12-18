use koota::prelude::*;

use crate::math::{add, scale};
use crate::traits::{Bullet, Time, Transform};

#[system]
pub fn update_bullets(
    mut bullets: Query<(Entity, &mut Bullet, &mut Transform)>,
    time: &Time,
    mut commands: Commands,
) {
    bullets.each(|(entity, bullet, transform)| {
        // Update bullet position
        transform.position = add(
            transform.position,
            scale(bullet.direction, bullet.speed * time.delta),
        );

        // Update lifetime
        bullet.time_alive += time.delta;
        if bullet.time_alive >= bullet.lifetime {
            commands.destroy(entity);
        }
    });
}
