use koota::prelude::*;

use crate::random::between;
use crate::traits::{Explosion, IsDying, IsEnemy, Rng, Transform};

#[system]
pub fn explode_dying_enemies(
    mut dying: Query<&Transform, (With<IsDying>, With<IsEnemy>)>,
    rng: &mut Rng,
    mut commands: Commands,
) {
    dying.each(|transform| {
        commands.spawn((
            Explosion {
                count: between(rng, 12.0, 20.0) as u32,
                ..Explosion::default()
            },
            Transform {
                position: transform.position,
                ..Transform::default()
            },
        ));
    });
}
