use koota::prelude::*;

use crate::traits::{AutoRotate, Time, Transform};

#[system]
pub fn update_auto_rotate(mut bodies: Query<(&mut Transform, &AutoRotate)>, time: &Time) {
    bodies.each(|(transform, auto_rotate)| {
        let angle = transform.rotation[1] + time.delta * auto_rotate.speed;
        transform.rotation[0] = angle;
        transform.rotation[1] = angle;

        // The quaternion of those Euler angles, which is what the view applies.
        let sin = libm::sinf(angle * 0.5);
        let cos = libm::cosf(angle * 0.5);
        transform.quaternion = [sin * cos, cos * sin, sin * sin, cos * cos];
    });
}
