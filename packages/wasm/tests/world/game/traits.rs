use koota::prelude::*;

#[derive(Trait)]
pub struct Position {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct Velocity {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct Health {
    pub value: i32,
}

#[derive(Trait)]
pub struct Transform {
    pub position: [f32; 3],
    pub scale: f64,
}

#[derive(Trait)]
pub struct Clock {
    pub delta: f32,
    pub ticks: u32,
}

#[derive(Trait)]
pub struct Frozen;

#[derive(Trait)]
pub struct Link {
    pub target: Entity,
}

#[derive(Trait)]
pub struct Counter {
    pub total: u64,
    pub _reserved: u8,
    pub step_size: i16,
}

#[derive(Trait)]
pub struct Engine {
    #[default(60.0)]
    pub speed: f32,
    #[default([0.0, 0.0, 0.0, 1.0])]
    pub quaternion: [f32; 4],
    #[default(-3)]
    pub gear: i32,
    #[default(1_400)]
    pub rpm: u64,
    pub heat: f32,
}

#[derive(Trait)]
pub struct Leader {
    pub entity: Entity,
}

#[derive(Trait)]
pub struct Lamp {
    pub lit: bool,
    #[default(true)]
    pub wired: bool,
    #[default([false, true])]
    pub fuses: [bool; 2],
    pub flips: u32,
}
