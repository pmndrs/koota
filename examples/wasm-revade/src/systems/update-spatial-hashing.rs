use koota::prelude::*;

use crate::space::Space;
use crate::traits::{IsEnemy, Transform};

/// Wide enough that the largest question a system asks, two units, touches a few cells.
const CELL: f32 = 4.0;

#[system]
pub fn update_spatial_hashing(
    mut enemies: Query<(Entity, &Transform), With<IsEnemy>>,
    mut space: Shared<Space>,
) {
    space.enemies.clear(CELL);
    enemies.each(|(entity, transform)| {
        space
            .enemies
            .insert(entity, transform.position[0], transform.position[1], 0.0);
    });
    space.enemies.build();
}
