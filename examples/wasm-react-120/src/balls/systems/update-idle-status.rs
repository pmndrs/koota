use koota::prelude::*;

use crate::balls::traits::{Ball, Dragging, IsIdle, Velocity};

const IDLE_THRESHOLD: f32 = 0.1;

#[inline(always)]
fn speed(velocity: &Velocity) -> f32 {
    (velocity.x * velocity.x + velocity.y * velocity.y).sqrt()
}

#[system]
pub fn update_idle_status(
    mut moving: Query<(Entity, &Velocity), (With<Ball>, Not<IsIdle>, Not<Dragging>)>,
    mut idle: Query<(Entity, &Velocity), (With<Ball>, With<IsIdle>, Not<Dragging>)>,
    mut dragged: Query<Entity, (With<Ball>, With<IsIdle>, With<Dragging>)>,
    mut commands: Commands,
) {
    // Add IsIdle to stopped balls
    moving.each(|(entity, velocity)| {
        if speed(velocity) < IDLE_THRESHOLD {
            commands.add::<IsIdle>(entity);
        }
    });

    // Remove IsIdle from moving balls
    idle.each(|(entity, velocity)| {
        if speed(velocity) >= IDLE_THRESHOLD {
            commands.remove::<IsIdle>(entity);
        }
    });

    // Remove IsIdle from dragged balls
    dragged.each(|entity| commands.remove::<IsIdle>(entity));
}
