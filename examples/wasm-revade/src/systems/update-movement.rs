use koota::prelude::*;

use crate::math::{add, length, scale};
use crate::traits::{Movement, Time, Transform};

#[system]
pub fn update_movement(mut bodies: Query<(&mut Transform, &mut Movement)>, time: &Time) {
    bodies.each(|(transform, movement)| {
        // Apply max speed
        let speed = length(movement.velocity);
        if speed > movement.max_speed {
            movement.velocity = scale(movement.velocity, movement.max_speed / speed);
        }
        movement.velocity = add(movement.velocity, movement.force);

        // Damp force
        movement.force = if length(movement.force) > 0.01 {
            scale(movement.force, 1.0 - 0.05)
        } else {
            [0.0; 3]
        };

        // Apply velocity
        transform.position = add(transform.position, scale(movement.velocity, time.delta));
    });
}
