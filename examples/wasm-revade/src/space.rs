use koota::prelude::*;
use koota::spatial::Grid;

/// Where the enemies are, rebuilt at the start of every frame for the systems that ask what is
/// near something.
#[derive(Scratch)]
pub struct Space {
    pub enemies: Grid<1024, 256>,
}
