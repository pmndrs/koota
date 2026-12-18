use crate::traits::Rng;

/// The next number in [0, 1). The state lives in a trait on the world.
pub fn next(rng: &mut Rng) -> f32 {
    let mut state = rng.state;
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    rng.state = state;
    (state >> 8) as f32 / 16_777_216.0
}

pub fn between(rng: &mut Rng, min: f32, max: f32) -> f32 {
    min + next(rng) * (max - min)
}
