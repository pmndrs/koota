use koota::prelude::*;

use crate::balls::traits::{Dragging, Position, Time, Velocity};

#[system]
pub fn move_bodies(mut bodies: Query<(&mut Position, &Velocity), Not<Dragging>>, time: &Time) {
    bodies.each(|(position, velocity)| {
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
    });
}
