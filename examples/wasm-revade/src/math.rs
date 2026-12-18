//! Vector helpers for the systems. Three does this work in the TS systems.

use koota::prelude::*;

pub type Vec3 = [f32; 3];

#[inline]
pub fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

#[inline]
pub fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
pub fn scale(a: Vec3, factor: f32) -> Vec3 {
    [a[0] * factor, a[1] * factor, a[2] * factor]
}

#[inline]
pub fn length(a: Vec3) -> f32 {
    (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt()
}

#[inline]
pub fn distance(a: Vec3, b: Vec3) -> f32 {
    length(sub(a, b))
}

/// A zero vector stays zero.
#[inline]
pub fn normalize(a: Vec3) -> Vec3 {
    let len = length(a);
    if len > 0.0 {
        scale(a, 1.0 / len)
    } else {
        a
    }
}

/// The rotation that turns the up axis onto a unit vector.
#[inline]
pub fn quaternion_from_up(to: Vec3) -> [f32; 4] {
    let r = to[1] + 1.0;
    // Pointing straight down has no single shortest turn, so pick the one around z.
    let [x, y, z, w] = if r < 1e-6 {
        [0.0, 0.0, 1.0, 0.0]
    } else {
        [to[2], 0.0, -to[0], r]
    };
    let len = (x * x + y * y + z * z + w * w).sqrt();
    [x / len, y / len, z / len, w / len]
}

/// The up axis turned by a rotation, which is the way something with that rotation faces.
#[inline]
pub fn rotate_up(quaternion: [f32; 4]) -> Vec3 {
    let [x, y, z, w] = quaternion;
    [
        2.0 * (x * y - w * z),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z + w * x),
    ]
}
