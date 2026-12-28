//! Bevy, Flecs and the Rust kernel run the same frame schedule. The store owns the ECS operations.
use alloc::vec;
use alloc::vec::Vec;

pub const LOOKUP: usize = 0;
pub const TWEENS: usize = 1;
pub const CROWD: usize = 2;
pub const PARTICLES: usize = 3;

pub trait Ecs: Sized {
    type Id: Copy;
    fn new(kind: usize) -> Self;
    fn spawn(&mut self, kind: usize, index: usize) -> Self::Id;
    /// The damage of every attacker and target pair.
    fn hits(&mut self, pairs: impl Iterator<Item = (Self::Id, Self::Id)>) -> f64;
    /// Structural changes made between these two calls can be applied together.
    fn begin_changes(&mut self) {}
    fn end_changes(&mut self) {}
    fn health(&mut self, id: Self::Id, value: f64);
    fn shield(&mut self, id: Self::Id, on: bool);
    fn start(&mut self, id: Self::Id, kind: usize);
    fn tweens(&mut self, drawn: &mut [f64]);
    fn tag(&mut self, id: Self::Id, tag: usize, on: bool);
    fn crowd(&mut self, drawn: &mut [f64]);
    fn heat(&mut self, id: Self::Id);
    fn particles(&mut self);
    fn finish(&mut self) {}
    fn state(&mut self, kind: usize, ids: &[Self::Id]) -> [f64; 4];
}

pub struct Scene<S: Ecs> {
    store: S,
    kind: usize,
    n: usize,
    frame: usize,
    ids: Vec<S::Id>,
    health: Vec<i64>,
    flags: Vec<u16>,
    committed: Vec<f64>,
    drawn: Vec<f64>,
    damage: f64,
    fleeing: i64,
    watchful: i64,
    expected: [f64; 2],
}

impl<S: Ecs> Scene<S> {
    pub fn new(kind: usize, n: usize) -> Self {
        let mut s = Self {
            store: S::new(kind),
            kind,
            n,
            frame: 0,
            ids: Vec::with_capacity(n),
            health: vec![100; n],
            flags: vec![0; n],
            committed: vec![0.; 4 * n],
            drawn: vec![0.; if kind == TWEENS { 5 * n } else { 3 * n / 2 }],
            damage: 0.,
            fleeing: 0,
            watchful: 0,
            expected: [0.; 2],
        };
        if kind != PARTICLES {
            for i in 0..n {
                let id = s.store.spawn(kind, i);
                s.ids.push(id);
                if kind == LOOKUP && i % 16 == 0 {
                    s.store.shield(id, true);
                    s.flags[i] = 1;
                } else if kind == CROWD {
                    let mix = (i as u32 + 1).wrapping_mul(0x9e3779b1);
                    let state = ((mix >> 8) % 3) as usize;
                    s.toggle(i, state);
                    if (mix >> 20) & 1 != 0 {
                        s.toggle(i, 4);
                    }
                    for k in 0..4 {
                        if mix >> (21 + k) & 1 != 0 {
                            s.toggle(i, 6 + k);
                        }
                    }
                    s.fleeing += i64::from(state == 2);
                    s.watchful += i64::from(state == 1);
                }
            }
        }
        if kind == CROWD {
            for j in n - n / 64..n {
                let i = (j * 1365) & (n - 1);
                s.toggle(i, 3);
                s.watchful -= i64::from(s.flags[i] & 2 != 0);
            }
            for j in n / 4..n {
                s.toggle((j * 683) & (n - 1), 5);
            }
        }
        s
    }

    fn toggle(&mut self, i: usize, tag: usize) {
        self.flags[i] ^= 1 << tag;
        self.store
            .tag(self.ids[i], tag, self.flags[i] & (1 << tag) != 0);
    }

    pub fn step(&mut self) {
        let n = self.n;
        let mask = n - 1;
        let f = self.frame & mask;
        self.frame += 1;
        match self.kind {
            LOOKUP => {
                let ids = &self.ids;
                let first = (f * (n / 4)) & mask;
                self.damage = self.store.hits(
                    (first..first + n / 4)
                        .map(|j| (ids[(j * 2731) & mask], ids[(j * 1365 + 7) & mask])),
                );
                self.store.begin_changes();
                for i in 0..n / 256 {
                    let j = ((f * (n / 256) + i) * 3277) & mask;
                    self.health[j] -= 1;
                    self.store.health(self.ids[j], self.health[j] as f64);
                }
                for i in 0..n / 512 {
                    let j = ((f * (n / 512) + i) * 819) & mask;
                    self.flags[j] ^= 1;
                    self.store.shield(self.ids[j], self.flags[j] != 0);
                }
                self.store.end_changes();
            }
            TWEENS => {
                self.store.begin_changes();
                for i in 0..n / 64 {
                    let slot = (f & 63) * (n / 64) + i;
                    for k in 0..4 {
                        let j = (slot * (1171 + 706 * k)) & mask;
                        self.store.start(self.ids[j], k);
                        self.committed[k * n + j] += 8.;
                    }
                }
                self.store.end_changes();
                self.store.tweens(&mut self.drawn);
                core::hint::black_box(&self.committed);
            }
            CROWD => {
                self.store.begin_changes();
                for i in 0..n / 32 {
                    let j = ((f * (n / 32) + i) * 2731) & mask;
                    let old = self.flags[j].trailing_zeros() as usize;
                    let new = (old + 1) % 3;
                    self.toggle(j, old);
                    self.toggle(j, new);
                    self.fleeing += i64::from(new == 2) - i64::from(old == 2);
                    if self.flags[j] & 8 == 0 {
                        self.watchful += i64::from(new == 1) - i64::from(old == 1);
                    }
                }
                let first = (f * (n / 64)) & mask;
                for i in 0..n / 64 {
                    let prev = ((first + n - n / 64 + i) * 1365) & mask;
                    let next = ((first + i) * 1365) & mask;
                    self.toggle(prev, 3);
                    self.toggle(next, 3);
                    self.watchful +=
                        i64::from(self.flags[prev] & 2 != 0) - i64::from(self.flags[next] & 2 != 0);
                }
                for i in 0..n / 64 {
                    self.toggle(((first + i) * 3277) & mask, 4);
                }
                for k in 0..4 {
                    for i in 0..n / 64 {
                        self.toggle(((first + i) * (1171 + 706 * k)) & mask, 6 + k);
                    }
                }
                for i in 0..n / 64 {
                    self.toggle(((first + n - 48 * (n / 64) + i) * 683) & mask, 5);
                    self.toggle(((first + i) * 683) & mask, 5);
                }
                self.store.end_changes();
                self.store.crowd(&mut self.drawn);
                self.expected[0] += self.fleeing as f64;
                self.expected[1] += self.watchful as f64;
            }
            PARTICLES => {
                self.store.begin_changes();
                for &id in self.ids.iter().step_by(2) {
                    self.store.heat(id);
                }
                self.ids.clear();
                for i in 0..n / 32 {
                    self.ids.push(self.store.spawn(PARTICLES, i));
                }
                self.store.end_changes();
                self.store.particles();
            }
            _ => unreachable!(),
        }
        self.store.finish();
    }

    pub fn state(&mut self) -> [f64; 4] {
        let result = self.store.state(self.kind, &self.ids);
        match self.kind {
            LOOKUP => [self.damage, result[0], result[1], result[2]],
            TWEENS | CROWD => {
                if self.kind == CROWD {
                    assert_eq!(result[0], self.expected[0] * 0.75);
                    assert_eq!(result[1], self.expected[1]);
                }
                [self.drawn.iter().sum(), result[0], result[1], result[2]]
            }
            _ => result,
        }
    }
}
