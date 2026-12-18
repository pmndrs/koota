use koota::prelude::*;

use crate::traits::{IsShieldVisible, ShieldVisibility, Time};

const BLINK_PERIOD: f32 = 250.0;
const TAU: f32 = 6.283_185_5;

#[system]
pub fn tick_shield_visibility(
    mut shields: Query<(Entity, &mut ShieldVisibility)>,
    time: &Time,
    mut commands: Commands,
) {
    shields.each(|(entity, shield)| {
        shield.current += time.delta * 1000.0;

        if shield.current >= shield.duration {
            commands.remove::<ShieldVisibility>(entity);
            commands.remove::<IsShieldVisible>(entity);
            return;
        }

        // Use sine wave for smooth blinking
        if libm::sinf(shield.current / BLINK_PERIOD * TAU) > 0.0 {
            commands.add::<IsShieldVisible>(entity);
        } else {
            commands.remove::<IsShieldVisible>(entity);
        }
    });
}
