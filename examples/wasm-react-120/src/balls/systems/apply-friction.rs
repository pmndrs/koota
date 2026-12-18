use koota::prelude::*;

use crate::balls::traits::{Dragging, Time, Velocity};

const FRICTION_PER_60: f32 = 0.95;

#[system]
pub fn apply_friction(mut bodies: Query<&mut Velocity, Not<Dragging>>, time: &Time) {
    let decay = libm::powf(FRICTION_PER_60, time.delta * 60.0);

    bodies.each(|velocity| {
        velocity.x *= decay;
        velocity.y *= decay;
    });
}
