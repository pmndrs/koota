use koota::prelude::*;

#[derive(Trait)]
pub struct Position {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

#[derive(Trait)]
pub struct Velocity {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

#[derive(Trait)]
pub struct Forces {
    pub coherence: [f32; 3],
    pub separation: [f32; 3],
    pub alignment: [f32; 3],
    pub avoid_edges: [f32; 3],
}

#[derive(Trait)]
pub struct Time {
    pub last: f64,
    pub delta: f32,
}

/// The settings the Rust systems read, copied from the TS config each frame.
#[derive(Trait)]
pub struct Config {
    pub max_velocity: f32,
    pub min_velocity: f32,
    pub avoid_edges_factor: f32,
    pub avoid_edges_max_distance: f32,
}
