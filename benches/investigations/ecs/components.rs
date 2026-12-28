use flecs_ecs::prelude::*;

// Bevy keeps a component in a table unless told otherwise. The ones that come and go are stored by
// entity, as Koota stores them by itself, so adding one moves no row.
#[derive(Component, bevy_ecs::component::Component)]
pub struct Position(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Velocity(pub f64, pub f64);
#[derive(Component, Clone, bevy_ecs::component::Component)]
pub struct Stats(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Health(pub f64);
#[derive(Component, Clone, bevy_ecs::component::Component)]
#[component(storage = "SparseSet")]
pub struct Shield(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Size(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Opacity(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Rotation(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Color(pub [f64; 3]);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Depth(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
#[component(storage = "SparseSet")]
pub struct Slide(pub f64, pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
#[component(storage = "SparseSet")]
pub struct Fade(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
#[component(storage = "SparseSet")]
pub struct Grow(pub f64, pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
#[component(storage = "SparseSet")]
pub struct Spin(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Fatigue(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Awareness(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Stamina(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Age(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
#[component(storage = "SparseSet")]
pub struct Heat(pub f64);
