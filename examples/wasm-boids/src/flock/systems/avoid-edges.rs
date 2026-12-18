use koota::prelude::*;

use crate::flock::traits::{Config, Forces, Position};

#[system]
pub fn avoid_edges(mut boids: Query<(&mut Forces, &Position)>, config: &Config) {
    // Only one of the four forces changes, so write its column instead of copying the whole trait.
    for mut table in boids.tables() {
        let count = table.len();
        let (forces, position) = table.columns();

        for i in 0..count {
            let (x, y, z) = (position.x[i], position.y[i], position.z[i]);
            let distance = (x * x + y * y + z * z).sqrt();

            forces.avoid_edges[i] = if distance > config.avoid_edges_max_distance {
                // Scale force by how far past the boundary (stronger the further out)
                let overshoot = distance - config.avoid_edges_max_distance;
                let strength = config.avoid_edges_factor * (1.0 + overshoot * 0.5);
                [
                    -x / distance * strength,
                    -y / distance * strength,
                    -z / distance * strength,
                ]
            } else {
                [0.0; 3]
            };
        }
    }
}
