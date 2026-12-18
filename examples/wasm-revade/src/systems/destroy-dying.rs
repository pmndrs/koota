use koota::prelude::*;

use crate::traits::IsDying;

#[system]
pub fn destroy_dying(mut dying: Query<Entity, With<IsDying>>, mut commands: Commands) {
    dying.each(|entity| commands.destroy(entity));
}
