use koota::prelude::*;

/// The host writes `now` before each frame, since only JS has a clock.
#[derive(Trait)]
pub struct Time {
    pub now: f64,
    pub current: f64,
    pub delta: f32,
}

#[derive(Trait)]
pub struct Timer {
    pub duration: f32,
    pub remaining: f32,
    /// Set to 1 when the timer runs out.
    pub completed: u8,
}

#[derive(Trait)]
pub struct Position {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct Scale {
    #[default(1.0)]
    pub value: f32,
}

#[derive(Trait)]
pub struct Velocity {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct Ball {
    #[default(10.0)]
    pub radius: f32,
    pub color: [u8; 3],
}

/// Spring-based scale wobble
#[derive(Trait)]
pub struct ScaleSpring {
    #[default(1.0)]
    pub current: f32,
    #[default(1.0)]
    pub target: f32,
    pub velocity: f32,
    #[default(200.0)]
    pub stiffness: f32,
    #[default(0.7)]
    pub damping: f32,
}

#[derive(Trait)]
pub struct IsIdle;

#[derive(Trait)]
pub struct WobblesOnIdle {
    #[default(4.0)]
    pub cooldown: f32,
    #[default(0.25)]
    pub strength: f32,
}

#[derive(Trait)]
pub struct WobblesOnHover {
    #[default(0.5)]
    pub strength: f32,
}

// Input

/// Where on the ball the pointer grabbed it, as an offset from its center.
#[derive(Trait)]
pub struct Dragging {
    pub offset: [f32; 2],
}

#[derive(Trait)]
pub struct Pointer {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct Wall {
    pub width: f32,
    pub height: f32,
}
