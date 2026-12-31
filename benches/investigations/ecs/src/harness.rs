//! Shared by every scenario. Reads the arguments, pins the state after setup, times the frames
//! and holds the arithmetic that JavaScript and Rust spell differently.
#![allow(dead_code)]
use std::hint::black_box;
use std::time::Instant;

/// One scenario on one engine. A variant names the group of the scenario file it stands for.
pub trait Sim {
    fn new(count: usize, variant: &str) -> Self;
    fn frame(&mut self);
    /// The sums the scenario file pins, added in the same order.
    fn checksum(&mut self) -> Vec<f64>;
    /// What the scenario file asserts in its snapshot.
    fn check(&mut self) {}
}

pub struct Spec {
    /// The frames the scenario file runs before it hands over the frame to time.
    pub setup: usize,
    /// The checksum the scenario file expects after setup, if it pins one.
    pub pinned: fn(variant: &str, count: usize) -> Option<f64>,
    /// Decimals of the pinned checksum that must match. The file compares fewer where the order
    /// of a sum is left to the engine.
    pub decimals: Option<usize>,
}

pub fn run<B: Sim, F: Sim>(spec: &Spec) {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [engine, variant, numbers @ ..] = args.as_slice() else {
        panic!("expected engine, variant, count, warmup, samples, batch")
    };
    let numbers: Vec<usize> = numbers.iter().map(|x| x.parse().unwrap()).collect();
    let [count, warm, samples, batch] = *numbers.as_slice() else {
        panic!("expected count, warmup, samples, batch")
    };
    match engine.as_str() {
        "bevy" => measure::<B>(spec, variant, count, warm, samples, batch),
        "flecs" => measure::<F>(spec, variant, count, warm, samples, batch),
        _ => panic!("unknown engine {engine}"),
    }
}

fn measure<S: Sim>(
    spec: &Spec,
    variant: &str,
    count: usize,
    warm: usize,
    samples: usize,
    batch: usize,
) {
    let mut sim = S::new(count, variant);
    for _ in 0..spec.setup {
        sim.frame();
    }
    let pinned = sim.checksum();
    if let Some(expected) = (spec.pinned)(variant, count) {
        let matches = match spec.decimals {
            Some(d) => format!("{:.*}", d, pinned[0]) == format!("{:.*}", d, expected),
            None => pinned[0] == expected,
        };
        assert!(
            matches,
            "checksum after setup is {:?}, the scenario pins {:?}",
            pinned[0], expected
        );
    }
    for _ in 0..warm {
        step(&mut sim);
    }
    let mut times = Vec::with_capacity(samples);
    for _ in 0..samples {
        let start = Instant::now();
        for _ in 0..batch {
            step(&mut sim);
        }
        times.push(start.elapsed().as_secs_f64() * 1e6 / batch as f64);
    }
    sim.check();
    let state = |sums: Vec<f64>| match spec.decimals {
        Some(_) => sums.into_iter().map(eight_digits).collect(),
        None => sums,
    };
    println!(
        "[{:?},{:?},{:?}]",
        state(pinned),
        state(sim.checksum()),
        times
    );
}

/// Where the order of a sum is left to the engine its last digits differ, so the engines are
/// compared by the first eight.
fn eight_digits(sum: f64) -> f64 {
    format!("{sum:.7e}").parse().unwrap()
}

/// A frame stays a call of its own. V8 replaces its first Wasm code from one call to the next, so
/// it would never replace a frame that was part of the loop above.
#[inline(never)]
fn step<S: Sim>(sim: &mut S) {
    sim.frame();
    black_box(sim);
}

/// `Math.imul(a, b) >>> 0`
pub fn imul(a: usize, b: u32) -> u32 {
    (a as u32).wrapping_mul(b)
}

/// An index a scenario wraps with `& MASK` after it may have gone below zero, as `(f - 1) * n`
/// does on the first frame. JavaScript wraps in two's complement, so the low bits are the same.
pub fn wrap(value: isize, mask: usize) -> usize {
    value as usize & mask
}

/// How many kinds of entity a variant mixes.
pub fn kinds_in(variant: &str) -> usize {
    if variant == "12 kinds" { 12 } else { 1 }
}

/// The kind of an entity where so many are mixed.
pub fn kind_of(index: usize, kinds: usize) -> usize {
    (imul(index + 1, 0x85ebca6b) >> 8) as usize % kinds
}

/// One number each, which an entity holds for life and no walk asks about.
macro_rules! traits_of_kinds {
    ($($name:ident)*) => {
        $(#[derive(bevy_ecs::component::Component, flecs_ecs::prelude::Component)]
        pub struct $name(pub f64);)*
    };
}
traits_of_kinds!(Shape0 Shape1 Shape2 Shape3 Material0 Material1 Material2);

/// Runs the body with the two traits an entity of a kind holds. Every kind holds as much data, and
/// 12 of them spread the entities over 12 archetypes.
#[allow(unused_macros)]
macro_rules! with_kind {
    ($kind:expr, |$shape:ident, $material:ident| $body:expr) => {
        $crate::harness::with_kind!(@ $kind, $shape, $material, $body,
            0 Shape0 Material0, 1 Shape1 Material0, 2 Shape2 Material0, 3 Shape3 Material0,
            4 Shape0 Material1, 5 Shape1 Material1, 6 Shape2 Material1, 7 Shape3 Material1,
            8 Shape0 Material2, 9 Shape1 Material2, 10 Shape2 Material2, 11 Shape3 Material2)
    };
    (@ $kind:expr, $shape:ident, $material:ident, $body:expr,
        $($number:literal $first:ident $second:ident),*) => {
        match $kind {
            $($number => {
                let $shape = $crate::harness::$first(1.);
                let $material = $crate::harness::$second(1.);
                $body
            })*
            _ => unreachable!(),
        }
    };
}
#[allow(unused_imports)]
pub(crate) use with_kind;

/// Spawns a Flecs entity with all it holds in one step: `spawn!(world, [tags], values)`. The bulk
/// builder is the only call of Flecs that takes values for a new entity. It copies them, so none may
/// own memory.
#[allow(unused_macros)]
macro_rules! spawn {
    ($world:expr, [$($id:expr),*], $($value:expr),* $(,)?) => {
        $world.entity_bulk(1)$(.set(&[$value]))*$(.add_id($id))*.build()[0]
    };
    ($world:expr, $($value:expr),* $(,)?) => {
        $crate::harness::spawn!($world, [], $($value),*)
    };
}
#[allow(unused_imports)]
pub(crate) use spawn;

/// `Math.round`, which rounds a half toward positive infinity.
pub fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}

// In Wasm the host is V8, which hands over its own.
#[cfg(target_arch = "wasm32")]
mod math {
    #[link(wasm_import_module = "math")]
    unsafe extern "C" {
        pub safe fn sin(x: f64) -> f64;
        pub safe fn cos(x: f64) -> f64;
    }
}
#[cfg(target_arch = "wasm32")]
#[allow(unused_imports)]
pub use math::{cos, sin};

/// `Math.sin` as V8 computes it, so a checksum built on it matches Koota's to the last bit.
#[cfg(not(target_arch = "wasm32"))]
pub fn sin(x: f64) -> f64 {
    let ix = high_word(x) & 0x7fffffff;
    if ix <= 0x3fe921fb {
        return kernel_sin(x, 0.0, false);
    }
    if ix >= 0x7ff00000 {
        return x - x;
    }
    match rem_pio2(x) {
        None => libm::sin(x),
        Some((n, y0, y1)) => match n & 3 {
            0 => kernel_sin(y0, y1, true),
            1 => kernel_cos(y0, y1),
            2 => -kernel_sin(y0, y1, true),
            _ => -kernel_cos(y0, y1),
        },
    }
}

/// `Math.cos` as V8 computes it.
#[cfg(not(target_arch = "wasm32"))]
pub fn cos(x: f64) -> f64 {
    let ix = high_word(x) & 0x7fffffff;
    if ix <= 0x3fe921fb {
        return kernel_cos(x, 0.0);
    }
    if ix >= 0x7ff00000 {
        return x - x;
    }
    match rem_pio2(x) {
        None => libm::cos(x),
        Some((n, y0, y1)) => match n & 3 {
            0 => kernel_cos(y0, y1),
            1 => -kernel_sin(y0, y1, true),
            2 => -kernel_cos(y0, y1),
            _ => kernel_sin(y0, y1, true),
        },
    }
}

// The functions below are ported from the fdlibm code in V8's src/base/ieee754.cc.
// They keep its order of operations and fuse each multiply with the add or subtract
// around it, as the compiler does for V8 on arm64. Both decide the last bit.
//
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
// Developed at SunSoft, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.

fn high_word(x: f64) -> i32 {
    (x.to_bits() >> 32) as i32
}

/// Sine of `x + y` for `|x|` up to pi/4, where `y` is the tail of `x`.
fn kernel_sin(x: f64, y: f64, tail: bool) -> f64 {
    if high_word(x) & 0x7fffffff < 0x3e400000 && x as i32 == 0 {
        return x;
    }
    let z = x * x;
    let v = z * x;
    let r = horner(
        z,
        &[
            1.58969099521155010221e-10,
            -2.50507602534068634195e-08,
            2.75573137070700676789e-06,
            -1.98412698298579493134e-04,
            8.33333333332248946124e-03,
        ],
    );
    let s1 = -1.66666666666666324348e-01;
    if tail {
        let inner = z.mul_add(0.5f64.mul_add(y, -(v * r)), -y);
        x - (-v).mul_add(s1, inner)
    } else {
        v.mul_add(z.mul_add(r, s1), x)
    }
}

/// Cosine of `x + y` for `|x|` up to pi/4, where `y` is the tail of `x`.
fn kernel_cos(x: f64, y: f64) -> f64 {
    let ix = high_word(x) & 0x7fffffff;
    if ix < 0x3e400000 && x as i32 == 0 {
        return 1.0;
    }
    let z = x * x;
    let r = z * horner(
        z,
        &[
            -1.13596475577881948265e-11,
            2.08757232129817482790e-09,
            -2.75573143513906633035e-07,
            2.48015872894767294178e-05,
            -1.38888888888741095749e-03,
            4.16666666666666019037e-02,
        ],
    );
    let rest = z.mul_add(r, -(x * y));
    if ix < 0x3fd33333 {
        return 1.0 - 0.5f64.mul_add(z, -rest);
    }
    let qx = if ix > 0x3fe90000 {
        0.28125
    } else {
        f64::from_bits(((ix - 0x00200000) as u64) << 32)
    };
    let iz = 0.5f64.mul_add(z, -qx);
    let a = 1.0 - qx;
    a - (iz - rest)
}

/// A polynomial in `z` with its highest coefficient first, each step one fused multiply and add.
fn horner(z: f64, coefficients: &[f64]) -> f64 {
    let mut sum = coefficients[0];
    for &coefficient in &coefficients[1..] {
        sum = z.mul_add(sum, coefficient);
    }
    sum
}

/// Reduces `x` to a multiple of pi/2 and a remainder with its tail.
/// Returns nothing above 2^19 * pi/2, which no scenario reaches.
fn rem_pio2(x: f64) -> Option<(i32, f64, f64)> {
    let hx = high_word(x);
    let ix = hx & 0x7fffffff;
    if ix <= 0x3fe921fb {
        return Some((0, x, 0.0));
    }
    if ix < 0x4002d97c {
        let sign = if hx > 0 { 1.0 } else { -1.0 };
        let mut z = x - sign * 1.57079632673412561417e+00;
        let tail = if ix != 0x3ff921fb {
            6.07710050650619224932e-11
        } else {
            z -= sign * 6.07710050630396597660e-11;
            2.02226624879595063154e-21
        };
        let y0 = z - sign * tail;
        return Some((sign as i32, y0, (z - y0) - sign * tail));
    }
    if ix > 0x413921fb {
        return None;
    }
    let t = x.abs();
    let n = t.mul_add(6.36619772367581382433e-01, 0.5) as i32;
    let f = n as f64;
    let mut r = (-f).mul_add(1.57079632673412561417e+00, t);
    let mut w = f * 6.07710050650619224932e-11;
    let mut y0 = r - w;
    if n >= 32 || ix == NPIO2_HW[(n - 1) as usize] {
        let j = ix >> 20;
        if j - ((high_word(y0) >> 20) & 0x7ff) > 16 {
            let t = r;
            w = f * 6.07710050630396597660e-11;
            r = t - w;
            w = f.mul_add(2.02226624879595063154e-21, -((t - r) - w));
            y0 = r - w;
            if j - ((high_word(y0) >> 20) & 0x7ff) > 49 {
                let t = r;
                w = f * 2.02226624871116645580e-21;
                r = t - w;
                w = f.mul_add(8.47842766036889956997e-32, -((t - r) - w));
                y0 = r - w;
            }
        }
    }
    let y1 = (r - y0) - w;
    if hx < 0 {
        Some((-n, -y0, -y1))
    } else {
        Some((n, y0, y1))
    }
}

/// The high words of the first 32 multiples of pi/2, where the quick reduction loses bits.
const NPIO2_HW: [i32; 32] = [
    0x3ff921fb, 0x400921fb, 0x4012d97c, 0x401921fb, 0x401f6a7a, 0x4022d97c, 0x4025fdbb, 0x402921fb,
    0x402c463a, 0x402f6a7a, 0x4031475c, 0x4032d97c, 0x40346b9c, 0x4035fdbb, 0x40378fdb, 0x403921fb,
    0x403ab41b, 0x403c463a, 0x403dd85a, 0x403f6a7a, 0x40407e4c, 0x4041475c, 0x4042106c, 0x4042d97c,
    0x4043a28c, 0x40446b9c, 0x404534ac, 0x4045fdbb, 0x4046c6cb, 0x40478fdb, 0x404858eb, 0x404921fb,
];

pub fn cbrt(x: f64) -> f64 {
    libm::cbrt(x)
}

/// The generator of `math/random`, so a scenario that scatters its entities places them alike.
pub struct Mulberry32(pub u32);

impl Mulberry32 {
    pub fn sample(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.
    }
}

/// The order `churn` leaves the survivors in: `total` entities are shuffled and the first
/// `total / 3 * 2` of them are destroyed.
pub fn churn_order(total: usize, random: &mut Mulberry32) -> Vec<usize> {
    let mut order: Vec<usize> = (0..total).collect();
    for i in (1..total).rev() {
        let j = (random.sample() * (i + 1) as f64).floor() as usize;
        order.swap(i, j);
    }
    order
}
