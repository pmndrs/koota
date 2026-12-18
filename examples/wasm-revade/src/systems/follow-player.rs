use koota::prelude::*;

use crate::math::{add, normalize, scale, sub};
use crate::traits::{IsEnemy, Movement, Target, Transform};

#[system]
pub fn follow_player(
    mut enemies: Query<(&Transform, &mut Movement, &Target), With<IsEnemy>>,
    targets: Lookup<&Transform>,
) {
    enemies.each(|(transform, movement, target)| {
        // A target that is gone, or has no transform, is not followed.
        let Some(target) = targets.get(target.entity) else {
            return;
        };

        // Apply damping to current velocity
        movement.velocity = scale(movement.velocity, movement.damping);

        // Calculate and apply acceleration towards target
        let toward = normalize(sub(target.position, transform.position));
        movement.velocity = add(movement.velocity, scale(toward, movement.thrust));
    });
}
