use koota::prelude::*;

use crate::flock::traits::{Forces, Time, Velocity};

#[system]
pub fn apply_forces(mut boids: Query<(&Forces, &mut Velocity)>, time: &Time) {
    boids.each(|(forces, velocity)| {
        for force in [
            forces.coherence,
            forces.separation,
            forces.alignment,
            forces.avoid_edges,
        ] {
            velocity.x += force[0] * time.delta;
            velocity.y += force[1] * time.delta;
            velocity.z += force[2] * time.delta;
        }
    });
}
