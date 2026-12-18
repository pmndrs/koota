use koota::prelude::*;

use crate::balls::traits::Time;

const LONGEST_FRAME: f32 = 1.0 / 30.0;

#[system]
pub fn update_time(time: &mut Time) {
    if time.current == 0.0 {
        time.current = time.now;
    }

    let delta = ((time.now - time.current) / 1000.0) as f32;
    time.delta = if delta > LONGEST_FRAME {
        LONGEST_FRAME
    } else {
        delta
    };
    time.current = time.now;
}
