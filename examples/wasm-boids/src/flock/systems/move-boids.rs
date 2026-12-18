use koota::prelude::*;

use crate::flock::traits::{Config, Position, Time, Velocity};

#[system]
pub fn move_boids(mut boids: Query<(&mut Position, &mut Velocity)>, time: &Time, config: &Config) {
    boids.each(|(position, velocity)| {
        // Clamp velocity magnitude
        let speed =
            (velocity.x * velocity.x + velocity.y * velocity.y + velocity.z * velocity.z).sqrt();

        let scale = if speed > config.max_velocity {
            config.max_velocity / speed
        } else if speed < config.min_velocity && speed > 0.0 {
            config.min_velocity / speed
        } else {
            1.0
        };
        velocity.x *= scale;
        velocity.y *= scale;
        velocity.z *= scale;

        // Add velocity to position
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
        position.z += velocity.z * time.delta;
    });
}
