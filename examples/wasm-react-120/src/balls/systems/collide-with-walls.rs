use koota::prelude::*;

use crate::balls::traits::{Ball, Position, Scale, Velocity, Wall};

const BOUNCE: f32 = 0.2;

#[inline(always)]
fn clamp(value: f32, min: f32, max: f32) -> f32 {
    let value = if value > max { max } else { value };
    if value < min {
        min
    } else {
        value
    }
}

#[system]
pub fn collide_with_walls(
    mut balls: Query<(&mut Position, &mut Velocity, &Ball, &Scale)>,
    wall: &Wall,
) {
    balls.each(|(position, velocity, ball, scale)| {
        let radius = ball.radius * scale.value;

        // Test the x-axis (left and right walls)
        let clamped_x = clamp(position.x, radius, wall.width - radius);
        let out_x = position.x - clamped_x; // < 0: left, > 0: right, 0: inside
        if out_x != 0.0 && velocity.x * out_x > 0.0 {
            velocity.x *= -BOUNCE;
        }
        position.x = clamped_x;

        // Test the y-axis (top and bottom walls)
        let clamped_y = clamp(position.y, radius, wall.height - radius);
        let out_y = position.y - clamped_y; // < 0: top, > 0: bottom, 0: inside
        if out_y != 0.0 && velocity.y * out_y > 0.0 {
            velocity.y *= -BOUNCE;
        }
        position.y = clamped_y;
    });
}
