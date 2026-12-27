use flecs_ecs::prelude::*;
#[derive(Component, bevy_ecs::component::Component)]
pub struct Position(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Velocity(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Stats(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Health(pub f64);
#[derive(Component, bevy_ecs::component::Component)]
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
pub struct Slide(pub f64, pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Fade(pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
pub struct Grow(pub f64, pub f64, pub f64);
#[derive(Component, bevy_ecs::component::Component)]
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
pub struct Heat(pub f64);
