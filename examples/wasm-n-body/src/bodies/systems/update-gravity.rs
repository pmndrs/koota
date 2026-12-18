use core::arch::wasm32::*;

use koota::prelude::*;

use crate::bodies::constants::STICKY;
use crate::bodies::traits::{Acceleration, Circle, Mass, Position, Time, Velocity};

/// Force on a body from one other body. A body at the same position, itself included, adds nothing.
#[inline(always)]
fn attract(x: f32, y: f32, mass: f32, other_x: f32, other_y: f32, other_mass: f32) -> (f32, f32) {
    let dx = other_x - x;
    let dy = other_y - y;
    // A compare instead of f32::max, which Wasm has no single instruction for.
    let distance_squared = dx * dx + dy * dy;
    let distance_squared = if distance_squared < STICKY {
        STICKY
    } else {
        distance_squared
    };
    let scale = mass * other_mass / (distance_squared * distance_squared.sqrt());
    (dx * scale, dy * scale)
}

/// Sums the force from a run of bodies, four at a time.
#[inline]
fn attract_run(x: f32, y: f32, mass: f32, xs: &[f32], ys: &[f32], masses: &[f32]) -> (f32, f32) {
    let count = xs.len().min(ys.len()).min(masses.len());
    let (body_x, body_y, body_mass) = (f32x4_splat(x), f32x4_splat(y), f32x4_splat(mass));
    let sticky = f32x4_splat(STICKY);
    let mut sum_x = f32x4_splat(0.0);
    let mut sum_y = f32x4_splat(0.0);

    let mut i = 0;
    while i + 4 <= count {
        // The loop bound keeps all three loads inside their slices.
        let (other_x, other_y, other_mass) = unsafe {
            (
                v128_load(xs.as_ptr().add(i) as *const v128),
                v128_load(ys.as_ptr().add(i) as *const v128),
                v128_load(masses.as_ptr().add(i) as *const v128),
            )
        };
        let dx = f32x4_sub(other_x, body_x);
        let dy = f32x4_sub(other_y, body_y);
        let distance_squared = f32x4_max(f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)), sticky);
        let scale = f32x4_div(
            f32x4_mul(body_mass, other_mass),
            f32x4_mul(distance_squared, f32x4_sqrt(distance_squared)),
        );
        sum_x = f32x4_add(sum_x, f32x4_mul(dx, scale));
        sum_y = f32x4_add(sum_y, f32x4_mul(dy, scale));
        i += 4;
    }

    let mut total_x = f32x4_extract_lane::<0>(sum_x)
        + f32x4_extract_lane::<1>(sum_x)
        + f32x4_extract_lane::<2>(sum_x)
        + f32x4_extract_lane::<3>(sum_x);
    let mut total_y = f32x4_extract_lane::<0>(sum_y)
        + f32x4_extract_lane::<1>(sum_y)
        + f32x4_extract_lane::<2>(sum_y)
        + f32x4_extract_lane::<3>(sum_y);
    while i < count {
        let (force_x, force_y) = attract(x, y, mass, xs[i], ys[i], masses[i]);
        total_x += force_x;
        total_y += force_y;
        i += 1;
    }
    (total_x, total_y)
}

#[system]
pub fn update_gravity(
    mut bodies: Query<(&Position, &mut Velocity, &Mass, &mut Acceleration), With<Circle>>,
    mut others: Query<(&Position, &Mass), (With<Velocity>, With<Circle>, With<Acceleration>)>,
    time: &Time,
) {
    for mut table in bodies.tables() {
        let count = table.len();
        let (position, velocity, mass, acceleration) = table.columns();

        for i in 0..count {
            let (x, y, body_mass) = (position.x[i], position.y[i], mass.value[i]);
            let mut total_x = 0.0;
            let mut total_y = 0.0;

            for mut other in others.tables() {
                let (other_position, other_mass) = other.columns();
                let (force_x, force_y) = attract_run(
                    x,
                    y,
                    body_mass,
                    other_position.x,
                    other_position.y,
                    other_mass.value,
                );
                total_x += force_x;
                total_y += force_y;
            }

            acceleration.x[i] = total_x;
            acceleration.y[i] = total_y;
            velocity.x[i] += total_x * time.delta / body_mass;
            velocity.y[i] += total_y * time.delta / body_mass;
        }
    }
}
