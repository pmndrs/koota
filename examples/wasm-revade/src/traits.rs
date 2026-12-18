use koota::prelude::*;

/// The host writes `now` before each frame, since only JS has a clock.
#[derive(Trait)]
pub struct Time {
    pub now: f64,
    pub last: f64,
    pub delta: f32,
}

/// Which keys are held, written by the host's key listeners. 1 is down.
#[derive(Trait)]
pub struct Keyboard {
    pub left: u8,
    pub right: u8,
    pub up: u8,
    pub down: u8,
    pub fire: u8,
}

/// State of the random number generator, so a world replays the same way from the same state.
#[derive(Trait)]
pub struct Rng {
    #[default(2463534242)]
    pub state: u32,
}

#[derive(Trait)]
pub struct EnemySpawner {
    #[default(1.0)]
    pub interval: f32,
    pub accumulated_time: f32,
    #[default(50)]
    pub max: u32,
}

/// Seconds until the player can fire again.
#[derive(Trait)]
pub struct Shooting {
    pub cooldown: f32,
}

#[derive(Trait)]
pub struct Input {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct AutoRotate {
    #[default(1.0)]
    pub speed: f32,
}

#[derive(Trait)]
pub struct Avoidance {
    #[default(1.5)]
    pub range: f32,
}

#[derive(Trait)]
pub struct Bullet {
    #[default(60.0)]
    pub speed: f32,
    pub direction: [f32; 3],
    #[default(2.0)]
    pub lifetime: f32,
    pub time_alive: f32,
}

#[derive(Trait)]
pub struct Explosion {
    #[default(500.0)]
    pub duration: f32,
    pub current: f32,
    #[default(12)]
    pub count: u32,
}

#[derive(Trait)]
pub struct Movement {
    pub velocity: [f32; 3],
    pub force: [f32; 3],
    #[default(1.0)]
    pub thrust: f32,
    #[default(10.0)]
    pub max_speed: f32,
    #[default(0.9)]
    pub damping: f32,
}

/// Where an entity is. A view binds its Three object with Ref and a system copies this into it.
#[derive(Trait)]
pub struct Transform {
    pub position: [f32; 3],
    /// Euler angles, kept as the state auto rotation advances.
    pub rotation: [f32; 3],
    #[default([0.0, 0.0, 0.0, 1.0])]
    pub quaternion: [f32; 4],
}

/// The entity an enemy chases.
#[derive(Trait)]
pub struct Target {
    pub entity: Entity,
}

/// The entity that fired a bullet.
#[derive(Trait)]
pub struct FiredBy {
    pub entity: Entity,
}

#[derive(Trait)]
pub struct ShieldVisibility {
    #[default(1400.0)]
    pub duration: f32,
    pub current: f32,
}

#[derive(Trait)]
pub struct IsShieldVisible;

#[derive(Trait)]
pub struct IsEnemy;

#[derive(Trait)]
pub struct IsPlayer;

#[derive(Trait)]
pub struct IsDying;
