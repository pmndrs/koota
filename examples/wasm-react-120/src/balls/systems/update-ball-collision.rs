use koota::prelude::*;
use koota::spatial::Grid;

use crate::balls::traits::{Ball, Position, Scale, Time, Velocity};

/// Where the balls are, rebuilt every frame so a ball only tests the ones near it.
#[derive(Scratch)]
pub struct Balls {
    pub grid: Grid<4096, 1024>,
}

/// How far one ball pushes another out of an overlap. Every ball works out its own push from
/// the balls near it, so nothing writes a second ball. A pair lands on the same result from both
/// sides.
#[inline(always)]
fn push(
    x: f32,
    y: f32,
    radius: f32,
    mass: f32,
    other_x: f32,
    other_y: f32,
    other_radius: f32,
) -> (f32, f32) {
    let radius_sum = radius + other_radius;
    let dx = x - other_x;
    let dy = y - other_y;

    // Circle overlap check. A ball is at distance zero from itself and pushes by nothing.
    let distance_squared = dx * dx + dy * dy;
    if distance_squared >= radius_sum * radius_sum {
        return (0.0, 0.0);
    }

    // Penetration along the center line, scaled by the radius sum
    let penetration = distance_squared.sqrt() - radius_sum; // negative

    // Mass-based momentum distribution. Area stands in for mass, and pi cancels.
    let other_mass = other_radius * other_radius;
    let amount = penetration / radius_sum * other_mass / (mass + other_mass);
    (dx * amount, dy * amount)
}

#[system]
pub fn update_ball_collision(
    mut balls: Query<(&Position, &mut Velocity, &Ball, &Scale)>,
    mut space: Shared<Balls>,
    time: &Time,
) {
    let inv_delta = if time.delta > 0.0 {
        1.0 / time.delta
    } else {
        0.0
    };

    // A cell as wide as the largest ball, so every overlap is within the neighboring cells.
    let mut largest = 0.0;
    for mut table in balls.tables() {
        let count = table.len();
        let (_, _, ball, scale) = table.columns();
        for row in 0..count {
            let radius = ball.radius[row] * scale.value[row];
            if radius > largest {
                largest = radius;
            }
        }
    }

    space.grid.clear(largest * 2.0);
    for mut table in balls.tables() {
        let count = table.len();
        let (position, _, ball, scale) = table.columns();
        for a in 0..count {
            let radius = ball.radius[a] * scale.value[a];
            space
                .grid
                .insert(Entity::default(), position.x[a], position.y[a], radius);
        }
    }
    space.grid.build();

    for mut table in balls.tables() {
        let count = table.len();
        let (position, velocity, ball, scale) = table.columns();

        for a in 0..count {
            let (x, y) = (position.x[a], position.y[a]);
            let radius = ball.radius[a] * scale.value[a];
            let mass = radius * radius;
            let mut total_x = 0.0;
            let mut total_y = 0.0;

            space.grid.near(x, y, radius + largest, |other| {
                let (push_x, push_y) = push(x, y, radius, mass, other.x, other.y, other.radius);
                total_x += push_x;
                total_y += push_y;
            });

            // Convert position-like offsets to per-second velocity impulses
            velocity.x[a] -= total_x * inv_delta;
            velocity.y[a] -= total_y * inv_delta;
        }
    }
}
