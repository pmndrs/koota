use koota::prelude::*;

use crate::traits::{Input, IsPlayer, Keyboard};

#[system]
pub fn poll_keyboard(mut players: Query<&mut Input, With<IsPlayer>>, keyboard: &Keyboard) {
    // Get horizontal and vertical input.
    let horizontal = keyboard.right as f32 - keyboard.left as f32;
    let vertical = keyboard.up as f32 - keyboard.down as f32;

    // Normalize the vector if moving diagonally.
    let length = (horizontal * horizontal + vertical * vertical).sqrt();
    players.each(|input| {
        if length > 0.0 {
            input.x = horizontal / length;
            input.y = vertical / length;
        } else {
            input.x = 0.0;
            input.y = 0.0;
        }
    });
}
