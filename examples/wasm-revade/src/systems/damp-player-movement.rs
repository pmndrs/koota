use koota::prelude::*;

use crate::math::scale;
use crate::traits::{Input, Movement};

#[system]
pub fn damp_player_movement(mut players: Query<(&mut Movement, &Input)>) {
    players.each(|(movement, input)| {
        if input.x == 0.0 && input.y == 0.0 {
            movement.velocity = scale(movement.velocity, movement.damping);
        }
    });
}
