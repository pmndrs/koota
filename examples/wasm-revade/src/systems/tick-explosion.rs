use koota::prelude::*;

use crate::traits::{Explosion, Time};

#[system]
pub fn tick_explosion(
    mut explosions: Query<(Entity, &mut Explosion)>,
    time: &Time,
    mut commands: Commands,
) {
    explosions.each(|(entity, explosion)| {
        explosion.current += time.delta * 1000.0;
        if explosion.current >= explosion.duration {
            commands.destroy(entity);
        }
    });
}
