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
pub struct Acceleration {
    pub x: f32,
    pub y: f32,
}

#[derive(Trait)]
pub struct Mass {
    pub value: f32,
}

#[derive(Trait)]
pub struct Circle {
    pub radius: f32,
}

#[derive(Trait)]
pub struct Color {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

#[derive(Trait)]
pub struct Repulse {
    pub force: f32,
    pub decay: f32,
    pub delay: f32,
}

#[derive(Trait)]
pub struct Time {
    pub last: f64,
    pub delta: f32,
}

#[derive(Trait)]
pub struct IsCentralMass;
