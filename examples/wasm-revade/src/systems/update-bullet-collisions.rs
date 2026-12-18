use koota::prelude::*;

use crate::space::Space;
use crate::traits::{Bullet, IsDying, Transform};

const HIT_RADIUS: f32 = 1.0;

#[system]
pub fn update_bullet_collisions(
    mut bullets: Query<(Entity, &Transform), With<Bullet>>,
    space: Shared<Space>,
    mut commands: Commands,
) {
    bullets.each(|(bullet, transform)| {
        let [x, y, _] = transform.position;
        let mut hit = false;

        space.enemies.near(x, y, HIT_RADIUS, |point| {
            let (dx, dy) = (point.x - x, point.y - y);
            if !hit && dx * dx + dy * dy < HIT_RADIUS * HIT_RADIUS {
                // Mark the bullet and the enemy, later systems react and destroy them
                commands.add::<IsDying>(point.entity);
                commands.add::<IsDying>(bullet);
                hit = true;
            }
        });
    });
}
