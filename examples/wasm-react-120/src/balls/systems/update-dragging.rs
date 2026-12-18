use koota::prelude::*;

use crate::balls::traits::{Dragging, Pointer, Position, Time, Velocity};

const BASE_ALPHA_60: f32 = 0.5;

#[system]
pub fn update_dragging(
    mut dragged: Query<(&mut Position, &mut Velocity, &Dragging)>,
    pointer: &Pointer,
    time: &Time,
) {
    let alpha = 1.0 - libm::powf(1.0 - BASE_ALPHA_60, time.delta * 60.0);
    let inv_delta = if time.delta > 0.0 {
        1.0 / time.delta
    } else {
        0.0
    };

    dragged.each(|(position, velocity, dragging)| {
        let old_x = position.x;
        let old_y = position.y;

        position.x = pointer.x - dragging.offset[0];
        position.y = pointer.y - dragging.offset[1];

        // Lerp velocity with position delta for smooth momentum
        let target_x = (position.x - old_x) * inv_delta;
        let target_y = (position.y - old_y) * inv_delta;
        velocity.x += (target_x - velocity.x) * alpha;
        velocity.y += (target_y - velocity.y) * alpha;
    });
}
