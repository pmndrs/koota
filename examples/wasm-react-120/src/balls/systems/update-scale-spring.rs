use koota::prelude::*;

use crate::balls::traits::{Scale, ScaleSpring, Time};

#[system]
pub fn update_scale_spring(mut springs: Query<(&mut ScaleSpring, &mut Scale)>, time: &Time) {
    springs.each(|(spring, scale)| {
        // Classic damped spring toward target using normalized damping ratio
        let displacement = spring.current - spring.target;
        let stiffness = spring.stiffness;

        let critical = 2.0 * stiffness.sqrt(); // mass = 1
        let damping = spring.damping * critical;

        let acceleration = -stiffness * displacement - damping * spring.velocity;

        spring.velocity += acceleration * time.delta;
        spring.current += spring.velocity * time.delta;

        scale.value = spring.current;
    });
}
