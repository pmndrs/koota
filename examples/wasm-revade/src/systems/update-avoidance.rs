use koota::prelude::*;

use crate::math::{add, length, normalize, scale};
use crate::space::Space;
use crate::traits::{Avoidance, Movement, Transform};

#[system]
pub fn update_avoidance(
    mut bodies: Query<(&Avoidance, &Transform, &mut Movement)>,
    space: Shared<Space>,
) {
    bodies.each(|(avoidance, transform, movement)| {
        let [x, y, _] = transform.position;
        let mut offset = [0.0; 3];
        let mut neighbors = 0.0;

        // Only the enemies are in the grid. A body finds itself there and adds no offset.
        space.enemies.near(x, y, avoidance.range, |point| {
            let to_point = [point.x - x, point.y - y, 0.0];
            if length(to_point) <= avoidance.range {
                offset = add(offset, to_point);
                neighbors += 1.0;
            }
        });

        if neighbors > 0.0 {
            let away = normalize(scale(offset, -1.0 / neighbors));
            movement.velocity = add(movement.velocity, scale(away, 2.0));
        }
    });
}
