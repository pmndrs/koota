//! Rust systems inside the Wasm kernel. Each table binds its columns once per walk.
use crate::sim_world::{locate, query, tables, w, WORLD};
use crate::{create_world, k_reset, ops, Query, ID_MASK};
use core::ptr::{addr_of_mut, null, null_mut};
use scene::{CROWD, LOOKUP, PARTICLES, TWEENS};

#[path = "scene.rs"]
mod scene;
type Id = u32;
const POSITION: u32 = 1;
const VELOCITY: u32 = 2;
const STATS: u32 = 3;
const HEALTH: u32 = 4;
const SHIELD: u32 = 5;
const SIZE: u32 = 6;
const OPACITY: u32 = 7;
const ROTATION: u32 = 8;
const COLOR: u32 = 9;
const DEPTH: u32 = 10;
const SLIDE: u32 = 11;
const FADE: u32 = 12;
const GROW: u32 = 13;
const SPIN: u32 = 14;
const FATIGUE: u32 = 15;
const AWARENESS: u32 = 16;
const STAMINA: u32 = 17;
const AGE: u32 = 18;
const HEAT: u32 = 19;
const FLAG: u32 = 20;
const VALUES: u32 = 1 << 31;

struct Store {
    walks: [*mut Query; 5],
}

impl Store {
    fn set(&self, id: Id, t: u32, on: bool) {
        unsafe {
            if on {
                ops::add(w(), id, t, null());
            } else {
                ops::remove(w(), id, t);
            }
        }
    }
    unsafe fn move_all(&self) {
        for t in tables(self.walks[0]) {
            let p = t.column(POSITION);
            let v = t.column(VELOCITY);
            for i in 0..t.count {
                *p.add(i) += *v.add(i);
                *p.add(t.stride + i) += *v.add(t.stride + i);
            }
        }
    }
}

impl scene::Ecs for Store {
    type Id = Id;
    fn new(kind: usize) -> Self {
        unsafe {
            let defaults: &[(u32, &[f64])] = &[
                (POSITION, &[0., 0.]),
                (VELOCITY, &[0.5, 0.25]),
                (STATS, &[0., 0.]),
                (HEALTH, &[100.]),
                (SHIELD, &[2.]),
                (SIZE, &[8., 4.]),
                (OPACITY, &[1.]),
                (ROTATION, &[0.]),
                (COLOR, &[1.; 3]),
                (DEPTH, &[0.]),
                (SLIDE, &[0.; 3]),
                (FADE, &[0.; 2]),
                (GROW, &[0.; 3]),
                (SPIN, &[0.; 2]),
                (FATIGUE, &[0.]),
                (AWARENESS, &[0.]),
                (STAMINA, &[1.]),
                (AGE, &[0.]),
                (HEAT, &[0.]),
            ];
            for &(id, values) in defaults {
                assert_eq!((*w()).register_trait(values.len(), false), id);
                (&mut (*w()).traits)[id as usize]
                    .defaults
                    .copy_from_slice(values);
            }
            for k in 0..10 {
                assert_eq!((*w()).register_trait(0, false), FLAG + k);
            }
            let mut walks = [null_mut(); 5];
            match kind {
                PARTICLES => {
                    walks[0] = query(&[POSITION, VELOCITY], &[], &[]);
                    walks[1] = query(&[HEAT], &[], &[]);
                    walks[2] = query(&[AGE], &[], &[]);
                }
                CROWD => {
                    walks[0] = query(&[POSITION, VELOCITY], &[], &[]);
                    walks[1] = query(&[POSITION, FLAG + 5], &[], &[]);
                    walks[2] = query(&[VELOCITY, FATIGUE, FLAG + 2], &[], &[]);
                    walks[3] = query(&[AWARENESS, FLAG + 1], &[FLAG + 3], &[]);
                }
                TWEENS => {
                    walks[0] = query(&[POSITION, SLIDE], &[], &[]);
                    walks[1] = query(&[OPACITY, FADE], &[], &[]);
                    walks[2] = query(&[SIZE, GROW], &[], &[]);
                    walks[3] = query(&[ROTATION, SPIN], &[], &[]);
                    walks[4] = query(&[POSITION, SIZE, OPACITY], &[], &[]);
                }
                _ => {}
            }
            Self { walks }
        }
    }
    fn spawn(&mut self, kind: usize, i: usize) -> Id {
        unsafe {
            let (values, traits): ([f64; 2], &[u32]) = match kind {
                LOOKUP => (
                    [5. + (i & 7) as f64, (i & 3) as f64],
                    &[STATS | VALUES, HEALTH],
                ),
                TWEENS => (
                    [i as f64 + 0.5, 0.25],
                    &[POSITION | VALUES, SIZE, OPACITY, ROTATION, COLOR, DEPTH],
                ),
                CROWD => (
                    [i as f64 + 0.5, 0.25],
                    &[
                        POSITION | VALUES,
                        VELOCITY,
                        FATIGUE,
                        AWARENESS,
                        HEALTH,
                        STAMINA,
                    ],
                ),
                _ => ([i as f64 + 0.5, 0.], &[POSITION | VALUES, VELOCITY, AGE]),
            };
            (&mut (*w()).header.values)[..2].copy_from_slice(&values);
            ops::spawn_with(w(), traits)
        }
    }
    fn hits(&mut self, pairs: impl Iterator<Item = (Id, Id)>) -> f64 {
        let mut damage = 0.;
        for (a, b) in pairs {
            unsafe {
                let (attacker, i) = locate((a & ID_MASK) as usize);
                let (target, j) = locate((b & ID_MASK) as usize);
                damage +=
                    *attacker.column(STATS).add(i) - *target.column(STATS).add(target.stride + j);
                if (*w()).has(b, SHIELD) {
                    damage -= *target.column(SHIELD).add(j);
                }
            }
        }
        damage
    }
    fn health(&mut self, id: Id, value: f64) {
        unsafe {
            let (table, row) = locate((id & ID_MASK) as usize);
            *table.column(HEALTH).add(row) = value;
        }
    }
    fn shield(&mut self, id: Id, on: bool) {
        self.set(id, SHIELD, on);
    }
    fn tag(&mut self, id: Id, k: usize, on: bool) {
        self.set(id, FLAG + k as u32, on);
    }
    fn heat(&mut self, id: Id) {
        unsafe {
            ops::add(w(), id, HEAT, [4.].as_ptr());
        }
    }
    fn particles(&mut self) {
        unsafe {
            self.move_all();
            for (walk, field, step, end) in [(1, HEAT, -1., 0.), (2, AGE, 1., 16.)] {
                ops::begin_defer(w());
                for t in tables(self.walks[walk]) {
                    let values = t.column(field);
                    for i in 0..t.count {
                        *values.add(i) += step;
                        if *values.add(i) == end {
                            let id = *t.entities.add(i);
                            if field == AGE {
                                ops::destroy(w(), id);
                            } else {
                                ops::remove(w(), id, HEAT);
                            }
                        }
                    }
                }
                ops::end_defer(w());
            }
        }
    }
    fn crowd(&mut self, drawn: &mut [f64]) {
        unsafe {
            self.move_all();
            let mut j = 0;
            for t in tables(self.walks[1]) {
                let p = t.column(POSITION);
                for i in 0..t.count {
                    drawn[j] = *p.add(i);
                    drawn[j + 1] = *p.add(t.stride + i);
                    j += 2;
                }
            }
            for t in tables(self.walks[2]) {
                let v = t.column(VELOCITY);
                let f = t.column(FATIGUE);
                for i in 0..t.count {
                    *f.add(i) += *v.add(i) + *v.add(t.stride + i);
                }
            }
            for t in tables(self.walks[3]) {
                let a = t.column(AWARENESS);
                for i in 0..t.count {
                    *a.add(i) += 1.;
                }
            }
        }
    }
    fn start(&mut self, id: Id, k: usize) {
        let step: &[f64] = match k {
            0 => &[0.5, 0.25, 8.],
            1 => &[0.125, 8.],
            2 => &[0.25, 0.5, 8.],
            _ => &[0.5, 8.],
        };
        unsafe {
            ops::add(w(), id, SLIDE + k as u32, step.as_ptr());
        }
    }
    fn tweens(&mut self, drawn: &mut [f64]) {
        unsafe {
            for (walk, field, tween, axes) in [
                (0, POSITION, SLIDE, 2),
                (1, OPACITY, FADE, 1),
                (2, SIZE, GROW, 2),
                (3, ROTATION, SPIN, 1),
            ] {
                ops::begin_defer(w());
                for t in tables(self.walks[walk]) {
                    let p = t.column(field);
                    let step = t.column(tween);
                    let left = step.add(axes * t.stride);
                    for i in 0..t.count {
                        *p.add(i) += *step.add(i);
                        if axes == 2 {
                            *p.add(t.stride + i) += *step.add(t.stride + i);
                        }
                        *left.add(i) -= 1.;
                        if *left.add(i) == 0. {
                            ops::remove(w(), *t.entities.add(i), tween);
                        }
                    }
                }
                ops::end_defer(w());
            }
            let mut j = 0;
            for t in tables(self.walks[4]) {
                let p = t.column(POSITION);
                let s = t.column(SIZE);
                let o = t.column(OPACITY);
                for i in 0..t.count {
                    drawn[j..j + 5].copy_from_slice(&[
                        *p.add(i),
                        *p.add(t.stride + i),
                        *s.add(i),
                        *s.add(t.stride + i),
                        *o.add(i),
                    ]);
                    j += 5;
                }
            }
        }
    }
    fn state(&mut self, kind: usize, ids: &[Id]) -> [f64; 4] {
        let mut sums = [0.; 4];
        unsafe {
            if kind == PARTICLES {
                for t in tables(self.walks[0]) {
                    for i in 0..t.count {
                        sums[0] += 1.;
                        sums[1] += *t.column(POSITION).add(i);
                        sums[2] += *t.column(POSITION).add(t.stride + i);
                        if (*w()).has(*t.entities.add(i), HEAT) {
                            sums[3] += *t.column(HEAT).add(i);
                        }
                    }
                }
                return sums;
            }
            for (i, &id) in ids.iter().enumerate() {
                let (t, row) = locate((id & ID_MASK) as usize);
                let get = |field, axis: usize| *t.column(field).add(axis * t.stride + row);
                let weight = (i + 1) as f64;
                match kind {
                    LOOKUP => {
                        sums[0] += weight * get(HEALTH, 0);
                        if (*w()).has(id, SHIELD) {
                            sums[1] += weight;
                            sums[2] += get(SHIELD, 0);
                        }
                    }
                    TWEENS => {
                        sums[0] += weight * get(ROTATION, 0);
                        for (k, axis) in [2, 1, 2, 1].into_iter().enumerate() {
                            let tween = SLIDE + k as u32;
                            if (*w()).has(id, tween) {
                                sums[1] += weight * (k + 1) as f64 * get(tween, axis);
                            }
                        }
                        sums[2] += get(COLOR, 1) + get(DEPTH, 0);
                    }
                    _ => {
                        sums[0] += get(FATIGUE, 0);
                        sums[1] += get(AWARENESS, 0);
                        for k in 0..10 {
                            if (*w()).has(id, FLAG + k) {
                                sums[2] += weight * (1 << k) as f64;
                            }
                        }
                        assert_eq!(get(HEALTH, 0) + get(STAMINA, 0), 101.);
                    }
                }
            }
        }
        sums
    }
}

static mut SCENE: core::mem::MaybeUninit<scene::Scene<Store>> = core::mem::MaybeUninit::uninit();
static mut RESULT: [f64; 4] = [0.; 4];

#[no_mangle]
pub extern "C" fn ecs_init(kind: usize, n: usize) {
    unsafe {
        k_reset();
        WORLD = create_world();
        addr_of_mut!(SCENE).write(core::mem::MaybeUninit::new(scene::Scene::new(kind, n)));
    }
}

#[no_mangle]
pub extern "C" fn ecs_frame() {
    unsafe {
        (*addr_of_mut!(SCENE)).assume_init_mut().step();
    }
}

#[no_mangle]
pub extern "C" fn ecs_state() -> *const f64 {
    unsafe {
        addr_of_mut!(RESULT).write((*addr_of_mut!(SCENE)).assume_init_mut().state());
        addr_of_mut!(RESULT).cast()
    }
}
