use koota::prelude::*;

use crate::balls::traits::{Time, Timer};

#[system]
pub fn update_timers(mut timers: Query<(Entity, &mut Timer)>, time: &Time, mut commands: Commands) {
    timers.each(|(entity, timer)| {
        timer.remaining -= time.delta;

        if timer.remaining <= 0.0 {
            timer.completed = 1;
            commands.remove::<Timer>(entity);
        }
    });
}
