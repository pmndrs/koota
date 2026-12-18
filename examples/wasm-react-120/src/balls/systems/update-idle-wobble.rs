use koota::prelude::*;

use crate::balls::traits::{IsIdle, ScaleSpring, Timer, WobblesOnIdle};

#[system]
pub fn update_idle_wobble(
    mut idle: Query<(Entity, &WobblesOnIdle, &mut ScaleSpring), (With<IsIdle>, Not<Timer>)>,
    mut commands: Commands,
) {
    idle.each(|(entity, wobble, spring)| {
        // Kick the spring, then wait out the cooldown before the next wobble.
        spring.velocity += wobble.strength;
        commands.insert(
            entity,
            Timer {
                duration: wobble.cooldown,
                remaining: wobble.cooldown,
                completed: 0,
            },
        );
    });
}
