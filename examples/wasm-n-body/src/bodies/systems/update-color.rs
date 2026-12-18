use koota::prelude::*;

use crate::bodies::constants::SPEED;
use crate::bodies::traits::{Color, Repulse, Velocity};

#[system]
pub fn update_color(mut bodies: Query<(&Velocity, &mut Color), Not<Repulse>>) {
    bodies.each(|(velocity, color)| {
        let speed = velocity.x.hypot(velocity.y);
        let f = (speed / 8.0 * SPEED.sqrt()).min(1.0);
        let red = (f - 0.2).max(0.0) / 0.8;
        let green = (f - 0.7).max(0.0) / 0.3;

        color.r = (red * 255.0).floor();
        color.g = (green * 255.0).floor();
        color.b = (f * 155.0 + 100.0).floor();
        color.a = 255.0;
    });
}
