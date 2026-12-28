use crate::components::{Stats, *};
use crate::scene::{CROWD, LOOKUP, TWEENS};
use flecs_ecs::prelude::*;

use crate::scene;
type Id = Entity;

// The flags that pick no walk stay out of the tables, so changing one moves no row. The others stay
// in tables, where a cached query finds them.
#[derive(Component)]
struct Flag0;
#[derive(Component)]
struct Flag1;
#[derive(Component)]
struct Flag2;
#[derive(Component)]
struct Flag3;
#[derive(Component)]
#[flecs(traits(DontFragment))]
struct Flag4;
#[derive(Component)]
struct Flag5;
#[derive(Component)]
#[flecs(traits(DontFragment))]
struct Flag6;
#[derive(Component)]
#[flecs(traits(DontFragment))]
struct Flag7;
#[derive(Component)]
#[flecs(traits(DontFragment))]
struct Flag8;
#[derive(Component)]
#[flecs(traits(DontFragment))]
struct Flag9;

pub struct Store {
    flags: [Entity; 10],
    movement: Query<(&'static mut Position, &'static Velocity)>,
    cool: Query<&'static mut Heat>,
    age: Query<&'static mut Age>,
    slide: Query<(&'static mut Position, &'static mut Slide)>,
    fade: Query<(&'static mut Opacity, &'static mut Fade)>,
    grow: Query<(&'static mut Size, &'static mut Grow)>,
    spin: Query<(&'static mut Rotation, &'static mut Spin)>,
    draw: Query<(&'static Position, &'static Size, &'static Opacity)>,
    visible: Query<&'static Position>,
    fleeing: Query<(&'static Velocity, &'static mut Fatigue)>,
    watchful: Query<&'static mut Awareness>,
    world: World,
}

impl Store {
    fn move_all(&mut self) {
        self.movement.each(|(p, v)| {
            p.0 += v.0;
            p.1 += v.1;
        });
    }
}

impl scene::Ecs for Store {
    type Id = Id;
    fn new(_: usize) -> Self {
        let world = World::new();
        let flags = [
            world.component_id::<Flag0>(),
            world.component_id::<Flag1>(),
            world.component_id::<Flag2>(),
            world.component_id::<Flag3>(),
            world.component_id::<Flag4>(),
            world.component_id::<Flag5>(),
            world.component_id::<Flag6>(),
            world.component_id::<Flag7>(),
            world.component_id::<Flag8>(),
            world.component_id::<Flag9>(),
        ];
        Self {
            movement: world
                .query::<(&mut Position, &Velocity)>()
                .set_cached()
                .build(),
            cool: world.query::<&mut Heat>().set_cached().build(),
            age: world.query::<&mut Age>().set_cached().build(),
            slide: world
                .query::<(&mut Position, &mut Slide)>()
                .set_cached()
                .build(),
            fade: world
                .query::<(&mut Opacity, &mut Fade)>()
                .set_cached()
                .build(),
            grow: world.query::<(&mut Size, &mut Grow)>().set_cached().build(),
            spin: world
                .query::<(&mut Rotation, &mut Spin)>()
                .set_cached()
                .build(),
            draw: world
                .query::<(&Position, &Size, &Opacity)>()
                .set_cached()
                .build(),
            visible: world
                .query::<&Position>()
                .with(flags[5])
                .set_cached()
                .build(),
            fleeing: world
                .query::<(&Velocity, &mut Fatigue)>()
                .with(flags[2])
                .set_cached()
                .build(),
            watchful: world
                .query::<&mut Awareness>()
                .with(flags[1])
                .without(flags[3])
                .set_cached()
                .build(),
            flags,
            world,
        }
    }
    fn spawn(&mut self, kind: usize, i: usize) -> Id {
        let p = Position(i as f64 + 0.5, 0.25);
        let e = self.world.entity();
        match kind {
            LOOKUP => e
                .set(Stats(5. + (i & 7) as f64, (i & 3) as f64))
                .set(Health(100.)),
            TWEENS => e
                .set(p)
                .set(Size(8., 4.))
                .set(Opacity(1.))
                .set(Rotation(0.))
                .set(Color([1.; 3]))
                .set(Depth(0.)),
            CROWD => e
                .set(p)
                .set(Velocity(0.5, 0.25))
                .set(Fatigue(0.))
                .set(Awareness(0.))
                .set(Health(100.))
                .set(Stamina(1.)),
            _ => e
                .set(Position(p.0, 0.))
                .set(Velocity(0.5, 0.25))
                .set(Age(0.)),
        }
        .id()
    }
    fn hits(&mut self, pairs: impl Iterator<Item = (Id, Id)>) -> f64 {
        let mut damage = 0.;
        for (a, b) in pairs {
            let attack = self.world.entity_from_id(a).cloned::<&Stats>().0;
            let target = self.world.entity_from_id(b);
            let (stats, shield) = target.cloned::<(&Stats, Option<&Shield>)>();
            damage += attack - stats.1 - shield.map_or(0., |v| v.0);
        }
        damage
    }
    fn begin_changes(&mut self) {
        self.world.defer_begin();
    }
    fn end_changes(&mut self) {
        self.world.defer_end();
    }
    fn health(&mut self, id: Id, value: f64) {
        self.world.entity_from_id(id).set(Health(value));
    }
    fn shield(&mut self, id: Id, on: bool) {
        let e = self.world.entity_from_id(id);
        if on {
            e.set(Shield(2.));
        } else {
            e.remove(Shield::id());
        }
    }
    fn heat(&mut self, id: Id) {
        self.world.entity_from_id(id).set(Heat(4.));
    }
    fn particles(&mut self) {
        self.move_all();
        self.world.defer(|| {
            self.cool.each_entity(|e, h| {
                h.0 -= 1.;
                if h.0 == 0. {
                    e.remove(Heat::id());
                }
            })
        });
        self.world.defer(|| {
            self.age.each_entity(|e, a| {
                a.0 += 1.;
                if a.0 == 16. {
                    e.destruct();
                }
            })
        });
    }
    fn tag(&mut self, id: Id, tag: usize, on: bool) {
        let e = self.world.entity_from_id(id);
        if on {
            e.add(self.flags[tag]);
        } else {
            e.remove(self.flags[tag]);
        }
    }
    fn crowd(&mut self, drawn: &mut [f64]) {
        self.move_all();
        let mut n = 0;
        self.visible.each(|p| {
            drawn[n] = p.0;
            drawn[n + 1] = p.1;
            n += 2;
        });
        self.fleeing.each(|(v, f)| f.0 += v.0 + v.1);
        self.watchful.each(|a| a.0 += 1.);
    }
    fn start(&mut self, id: Id, k: usize) {
        let e = self.world.entity_from_id(id);
        match k {
            0 => e.set(Slide(0.5, 0.25, 8.)),
            1 => e.set(Fade(0.125, 8.)),
            2 => e.set(Grow(0.25, 0.5, 8.)),
            _ => e.set(Spin(0.5, 8.)),
        };
    }
    fn tweens(&mut self, drawn: &mut [f64]) {
        self.world.defer(|| {
            self.slide.each_entity(|e, (p, t)| {
                p.0 += t.0;
                p.1 += t.1;
                t.2 -= 1.;
                if t.2 == 0. {
                    e.remove(Slide::id());
                }
            })
        });
        self.world.defer(|| {
            self.fade.each_entity(|e, (opacity, t)| {
                opacity.0 += t.0;
                t.1 -= 1.;
                if t.1 == 0. {
                    e.remove(Fade::id());
                }
            })
        });
        self.world.defer(|| {
            self.grow.each_entity(|e, (size, t)| {
                size.0 += t.0;
                size.1 += t.1;
                t.2 -= 1.;
                if t.2 == 0. {
                    e.remove(Grow::id());
                }
            })
        });
        self.world.defer(|| {
            self.spin.each_entity(|e, (angle, t)| {
                angle.0 += t.0;
                t.1 -= 1.;
                if t.1 == 0. {
                    e.remove(Spin::id());
                }
            })
        });
        let mut i = 0;
        self.draw.each(|(p, size, o)| {
            drawn[i..i + 5].copy_from_slice(&[p.0, p.1, size.0, size.1, o.0]);
            i += 5;
        });
    }
    fn state(&mut self, kind: usize, ids: &[Id]) -> [f64; 4] {
        let mut sums = [0.; 4];
        if kind == scene::PARTICLES {
            self.world
                .new_query::<(&Position, Option<&Heat>)>()
                .each(|(p, h)| {
                    sums[0] += 1.;
                    sums[1] += p.0;
                    sums[2] += p.1;
                    sums[3] += h.map_or(0., |h| h.0);
                });
            return sums;
        }
        for (i, &id) in ids.iter().enumerate() {
            let e = self.world.entity_from_id(id);
            let w = (i + 1) as f64;
            match kind {
                LOOKUP => e.get::<(&Health, Option<&Shield>)>(|(h, s)| {
                    sums[0] += w * h.0;
                    if let Some(s) = s {
                        sums[1] += w;
                        sums[2] += s.0;
                    }
                }),
                TWEENS => e.get::<(
                    &Rotation,
                    Option<&Slide>,
                    Option<&Fade>,
                    Option<&Grow>,
                    Option<&Spin>,
                    &Color,
                    &Depth,
                )>(|(r, s, f, g, t, c, d)| {
                    sums[0] += w * r.0;
                    sums[1] += w
                        * (s.map_or(0., |v| v.2)
                            + f.map_or(0., |v| v.1) * 2.
                            + g.map_or(0., |v| v.2) * 3.
                            + t.map_or(0., |v| v.1) * 4.);
                    sums[2] += c.0[1] + d.0;
                }),
                _ => {
                    e.get::<(&Fatigue, &Awareness, &Health, &Stamina)>(|(f, a, h, s)| {
                        sums[0] += f.0;
                        sums[1] += a.0;
                        assert_eq!(h.0 + s.0, 101.);
                    });
                    for (k, flag) in self.flags.iter().enumerate() {
                        if e.has(*flag) {
                            sums[2] += w * (1 << k) as f64;
                        }
                    }
                }
            }
        }
        sums
    }
}
