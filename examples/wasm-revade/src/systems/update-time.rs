use koota::prelude::*;

use crate::traits::Time;

const LONGEST_FRAME: f32 = 1.0 / 30.0;

#[system]
pub fn update_time(time: &mut Time) {
    if time.last == 0.0 {
        time.last = time.now;
    }

    let delta = ((time.now - time.last) / 1000.0) as f32;
    time.delta = if delta > LONGEST_FRAME {
        LONGEST_FRAME
    } else {
        delta
    };
    time.last = time.now;
}
