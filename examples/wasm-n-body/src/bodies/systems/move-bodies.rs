use koota::prelude::*;

use crate::bodies::constants::SPEED;
use crate::bodies::traits::{Position, Time, Velocity};

#[system]
pub fn move_bodies(mut bodies: Query<(&mut Position, &Velocity)>, time: &Time) {
    bodies.each(|(position, velocity)| {
        position.x += SPEED * velocity.x * time.delta;
        position.y += SPEED * velocity.y * time.delta;
    });
}
