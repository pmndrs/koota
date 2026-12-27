extern crate alloc;
mod bevy;
mod components;
mod flecs;
mod scene;

use std::hint::black_box;
use std::time::Instant;

fn main() {
    let engine = std::env::args().nth(1).unwrap();
    let args: Vec<usize> = std::env::args()
        .skip(2)
        .map(|x| x.parse().unwrap())
        .collect();
    match engine.as_str() {
        "bevy" => measure::<bevy::Store>(&args),
        "flecs" => measure::<flecs::Store>(&args),
        _ => panic!("unknown ECS"),
    }
}
fn measure<S: scene::Ecs>(args: &[usize]) {
    let [kind, n, warm, samples, batch] = *args else {
        panic!("expected scenario, size, warmup, samples, batch")
    };
    let mut s = scene::Scene::<S>::new(kind, n);
    for _ in 0..warm {
        s.step();
    }
    let mut times = Vec::with_capacity(samples);
    for _ in 0..samples {
        let start = Instant::now();
        for _ in 0..batch {
            s.step();
            black_box(&s);
        }
        times.push(start.elapsed().as_secs_f64() * 1e6 / batch as f64);
    }
    let measured = s.state();
    s.step();
    println!("[{:?},{:?},{:?}]", measured, s.state(), times);
}
