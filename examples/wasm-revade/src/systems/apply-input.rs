use koota::prelude::*;

use crate::math::{add, normalize, quaternion_from_up};
use crate::traits::{Input, IsPlayer, Movement, Time, Transform};

#[system]
pub fn apply_input(
    mut players: Query<(&Input, &mut Transform, &mut Movement), With<IsPlayer>>,
    time: &Time,
) {
    players.each(|(input, transform, movement)| {
        let push = movement.thrust * time.delta * 100.0;
        movement.velocity = add(movement.velocity, [input.x * push, input.y * push, 0.0]);
        transform.quaternion = quaternion_from_up(normalize(movement.velocity));
    });
}
