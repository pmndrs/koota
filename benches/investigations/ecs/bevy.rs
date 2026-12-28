use crate::components::*;
use crate::scene::{CROWD, LOOKUP, TWEENS};
use bevy_ecs::prelude::*;

use crate::scene;
type Id = Entity;

#[derive(Component)]
#[component(storage = "SparseSet")]
struct Flag<const K: usize>;
type Tween<T, U> = QueryState<(Id, &'static mut T, &'static mut U)>;
type Watchful = QueryState<&'static mut Awareness, (With<Flag<1>>, Without<Flag<3>>)>;
pub struct Store {
    world: World,
    pending: Vec<Id>,
    attackers: QueryState<&'static Stats>,
    targets: QueryState<(&'static Stats, Option<&'static Shield>)>,
    movement: QueryState<(&'static mut Position, &'static Velocity)>,
    cool: QueryState<(Id, &'static mut Heat)>,
    age: QueryState<(Id, &'static mut Age)>,
    slide: Tween<Position, Slide>,
    fade: Tween<Opacity, Fade>,
    grow: Tween<Size, Grow>,
    spin: Tween<Rotation, Spin>,
    draw: QueryState<(&'static Position, &'static Size, &'static Opacity)>,
    visible: QueryState<&'static Position, With<Flag<5>>>,
    fleeing: QueryState<(&'static Velocity, &'static mut Fatigue), With<Flag<2>>>,
    watchful: Watchful,
}

impl Store {
    fn move_all(&mut self) {
        self.movement
            .iter_mut(&mut self.world)
            .for_each(|(mut p, v)| *p = Position(p.0 + v.0, p.1 + v.1));
    }
}

impl scene::Ecs for Store {
    type Id = Id;
    fn new(_: usize) -> Self {
        let mut world = World::new();
        Self {
            attackers: world.query(),
            targets: world.query(),
            movement: world.query(),
            cool: world.query(),
            age: world.query(),
            slide: world.query(),
            fade: world.query(),
            grow: world.query(),
            spin: world.query(),
            draw: world.query(),
            visible: world.query_filtered(),
            fleeing: world.query_filtered(),
            watchful: world.query_filtered(),
            pending: Vec::new(),
            world,
        }
    }
    fn spawn(&mut self, kind: usize, i: usize) -> Id {
        let p = Position(i as f64 + 0.5, 0.25);
        match kind {
            LOOKUP => self
                .world
                .spawn((Stats(5. + (i & 7) as f64, (i & 3) as f64), Health(100.)))
                .id(),
            TWEENS => self
                .world
                .spawn((
                    p,
                    Size(8., 4.),
                    Opacity(1.),
                    Rotation(0.),
                    Color([1.; 3]),
                    Depth(0.),
                ))
                .id(),
            CROWD => self
                .world
                .spawn((
                    p,
                    Velocity(0.5, 0.25),
                    Fatigue(0.),
                    Awareness(0.),
                    Health(100.),
                    Stamina(1.),
                ))
                .id(),
            _ => self
                .world
                .spawn((Position(p.0, 0.), Velocity(0.5, 0.25), Age(0.)))
                .id(),
        }
    }
    fn finish(&mut self) {
        self.world.clear_trackers();
    }
    fn hits(&mut self, pairs: impl Iterator<Item = (Id, Id)>) -> f64 {
        // A system reads other entities through its queries.
        let attackers = self.attackers.query(&self.world);
        let targets = self.targets.query(&self.world);
        let mut damage = 0.;
        for (a, b) in pairs {
            let (target, shield) = targets.get(b).unwrap();
            damage += attackers.get(a).unwrap().0 - target.1 - shield.map_or(0., |s| s.0);
        }
        damage
    }
    fn health(&mut self, id: Id, value: f64) {
        self.world.get_mut::<Health>(id).unwrap().0 = value;
    }
    fn shield(&mut self, id: Id, on: bool) {
        let mut e = self.world.entity_mut(id);
        if on {
            e.insert(Shield(2.));
        } else {
            e.remove::<Shield>();
        }
    }
    fn heat(&mut self, id: Id) {
        self.world.entity_mut(id).insert(Heat(4.));
    }
    fn particles(&mut self) {
        self.move_all();
        for (e, mut heat) in self.cool.iter_mut(&mut self.world) {
            heat.0 -= 1.;
            if heat.0 == 0. {
                self.pending.push(e);
            }
        }
        for e in self.pending.drain(..) {
            self.world.entity_mut(e).remove::<Heat>();
        }
        for (e, mut age) in self.age.iter_mut(&mut self.world) {
            age.0 += 1.;
            if age.0 == 16. {
                self.pending.push(e);
            }
        }
        for e in self.pending.drain(..) {
            self.world.despawn(e);
        }
    }
    fn tag(&mut self, id: Id, tag: usize, on: bool) {
        fn set<const K: usize>(mut e: EntityWorldMut, on: bool) {
            if on {
                e.insert(Flag::<K>);
            } else {
                e.remove::<Flag<K>>();
            }
        }
        let e = self.world.entity_mut(id);
        match tag {
            0 => set::<0>(e, on),
            1 => set::<1>(e, on),
            2 => set::<2>(e, on),
            3 => set::<3>(e, on),
            4 => set::<4>(e, on),
            5 => set::<5>(e, on),
            6 => set::<6>(e, on),
            7 => set::<7>(e, on),
            8 => set::<8>(e, on),
            9 => set::<9>(e, on),
            _ => unreachable!(),
        }
    }
    fn crowd(&mut self, drawn: &mut [f64]) {
        self.move_all();
        let mut n = 0;
        for p in self.visible.iter(&self.world) {
            drawn[n] = p.0;
            drawn[n + 1] = p.1;
            n += 2;
        }
        for (v, mut f) in self.fleeing.iter_mut(&mut self.world) {
            f.0 += v.0 + v.1;
        }
        for mut a in self.watchful.iter_mut(&mut self.world) {
            a.0 += 1.;
        }
    }
    fn start(&mut self, id: Id, k: usize) {
        let mut e = self.world.entity_mut(id);
        match k {
            0 => e.insert(Slide(0.5, 0.25, 8.)),
            1 => e.insert(Fade(0.125, 8.)),
            2 => e.insert(Grow(0.25, 0.5, 8.)),
            _ => e.insert(Spin(0.5, 8.)),
        };
    }
    fn tweens(&mut self, drawn: &mut [f64]) {
        for (e, mut p, mut t) in self.slide.iter_mut(&mut self.world) {
            *p = Position(p.0 + t.0, p.1 + t.1);
            t.2 -= 1.;
            if t.2 == 0. {
                self.pending.push(e);
            }
        }
        for e in self.pending.drain(..) {
            self.world.entity_mut(e).remove::<Slide>();
        }
        for (e, mut opacity, mut t) in self.fade.iter_mut(&mut self.world) {
            opacity.0 += t.0;
            t.1 -= 1.;
            if t.1 == 0. {
                self.pending.push(e);
            }
        }
        for e in self.pending.drain(..) {
            self.world.entity_mut(e).remove::<Fade>();
        }
        for (e, mut size, mut t) in self.grow.iter_mut(&mut self.world) {
            *size = Size(size.0 + t.0, size.1 + t.1);
            t.2 -= 1.;
            if t.2 == 0. {
                self.pending.push(e);
            }
        }
        for e in self.pending.drain(..) {
            self.world.entity_mut(e).remove::<Grow>();
        }
        for (e, mut angle, mut t) in self.spin.iter_mut(&mut self.world) {
            angle.0 += t.0;
            t.1 -= 1.;
            if t.1 == 0. {
                self.pending.push(e);
            }
        }
        for e in self.pending.drain(..) {
            self.world.entity_mut(e).remove::<Spin>();
        }
        let mut n = 0;
        for (p, size, o) in self.draw.iter(&self.world) {
            drawn[n..n + 5].copy_from_slice(&[p.0, p.1, size.0, size.1, o.0]);
            n += 5;
        }
    }
    fn state(&mut self, kind: usize, ids: &[Id]) -> [f64; 4] {
        let mut sums = [0.; 4];
        if kind == scene::PARTICLES {
            for (p, h) in self
                .world
                .query::<(&Position, Option<&Heat>)>()
                .iter(&self.world)
            {
                sums[0] += 1.;
                sums[1] += p.0;
                sums[2] += p.1;
                sums[3] += h.map_or(0., |h| h.0);
            }
            return sums;
        }
        for (i, &id) in ids.iter().enumerate() {
            let e = self.world.entity(id);
            let w = (i + 1) as f64;
            match kind {
                LOOKUP => {
                    sums[0] += w * e.get::<Health>().unwrap().0;
                    if let Some(s) = e.get::<Shield>() {
                        sums[1] += w;
                        sums[2] += s.0;
                    }
                }
                TWEENS => {
                    sums[0] += w * e.get::<Rotation>().unwrap().0;
                    sums[1] += w
                        * (e.get::<Slide>().map_or(0., |v| v.2)
                            + e.get::<Fade>().map_or(0., |v| v.1) * 2.
                            + e.get::<Grow>().map_or(0., |v| v.2) * 3.
                            + e.get::<Spin>().map_or(0., |v| v.1) * 4.);
                    sums[2] += e.get::<Color>().unwrap().0[1] + e.get::<Depth>().unwrap().0;
                }
                _ => {
                    sums[0] += e.get::<Fatigue>().unwrap().0;
                    sums[1] += e.get::<Awareness>().unwrap().0;
                    let flags = [
                        e.contains::<Flag<0>>(),
                        e.contains::<Flag<1>>(),
                        e.contains::<Flag<2>>(),
                        e.contains::<Flag<3>>(),
                        e.contains::<Flag<4>>(),
                        e.contains::<Flag<5>>(),
                        e.contains::<Flag<6>>(),
                        e.contains::<Flag<7>>(),
                        e.contains::<Flag<8>>(),
                        e.contains::<Flag<9>>(),
                    ];
                    for (k, held) in flags.into_iter().enumerate() {
                        if held {
                            sums[2] += w * (1 << k) as f64;
                        }
                    }
                    assert_eq!(
                        e.get::<Health>().unwrap().0 + e.get::<Stamina>().unwrap().0,
                        101.
                    );
                }
            }
        }
        sums
    }
}
