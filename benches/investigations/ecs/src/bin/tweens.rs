#![allow(dead_code)]
//! scenarios/tweens. Variant: `automatic`, the group that leaves the storage of a tween to Koota.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 256,
    pinned: |_, _| None,
    decimals: None,
};

/// The frames a tween runs for.
const LIFE: usize = 8;
/// Odd strides visit every element, each kind in an order of its own, so the kinds combine freely.
const STRIDES: [usize; 4] = [1171, 1877, 2583, 3289];

/// The side of the frame that no engine owns: which elements start a tween and what that must
/// leave behind.
struct Plan {
    count: usize,
    frames: usize,
    /// The steps each tween of an element will have taken once it has run out, by kind.
    committed: Vec<f64>,
}

/// What a check reads from one element. A tween that is not running has no frames left.
struct Element {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    opacity: f64,
    angle: f64,
    g: f64,
    z: f64,
    left: [Option<f64>; 4],
}

impl Plan {
    fn new(count: usize) -> Self {
        Self {
            count,
            frames: 0,
            committed: vec![0.; 4 * count],
        }
    }

    /// The elements that start a slide, a fade, a grow and a spin this frame. Sixty-four frames
    /// of eight starts reach every element once.
    fn start(&mut self, mut start: impl FnMut([usize; 4])) {
        let mask = self.count - 1;
        let first = (self.frames & 63) * (self.count / 64);
        self.frames += 1;
        for i in 0..self.count / 64 {
            let slot = first + i;
            let elements = STRIDES.map(|stride| (slot * stride) & mask);
            start(elements);
            for k in 0..4 {
                self.committed[k * self.count + elements[k]] += LIFE as f64;
            }
        }
    }

    /// Compares the elements and one fresh draw with what the starts so far must have left.
    /// Takes the buffer drawn, the tweens running by kind and a read of each element.
    fn check(&self, drawn: &[f64], running: [usize; 4], mut element: impl FnMut(usize) -> Element) {
        let (count, mask) = (self.count, self.count - 1);
        // The frames each element's tween still has to run, by kind. A tween started n frames
        // ago has been advanced n + 1 times.
        let mut left = vec![0.; 4 * count];
        for age in 0..(LIFE - 1).min(self.frames) {
            let first = ((self.frames - 1 - age) & 63) * (count / 64);
            for i in 0..count / 64 {
                for k in 0..4 {
                    left[k * count + (((first + i) * STRIDES[k]) & mask)] = (LIFE - 1 - age) as f64;
                }
            }
        }
        let mut expected_drawn = 0.;
        for i in 0..count {
            let element = element(i);
            let mut steps = [0.; 4];
            for k in 0..4 {
                let remaining = left[k * count + i];
                assert_eq!(element.left[k].is_some(), remaining != 0.);
                if let Some(left) = element.left[k] {
                    assert_eq!(left, remaining);
                }
                steps[k] = self.committed[k * count + i] - remaining;
            }
            assert_eq!(element.x, i as f64 + 0.5 + steps[0] * 0.5);
            assert_eq!(element.y, 0.25 + steps[0] * 0.25);
            assert_eq!(element.opacity, 1. + steps[1] * 0.125);
            assert_eq!(element.w, 8. + steps[2] * 0.25);
            assert_eq!(element.h, 4. + steps[2] * 0.5);
            assert_eq!(element.angle, steps[3] * 0.5);
            assert_eq!(element.g, 1.);
            assert_eq!(element.z, 0.);
            expected_drawn += element.x + element.y + element.w + element.h + element.opacity;
        }
        let mut drawn_sum = 0.;
        for value in drawn {
            drawn_sum += value;
        }
        assert_eq!(drawn.len(), 5 * count);
        assert_eq!(drawn_sum, expected_drawn);
        for k in 0..4 {
            assert_eq!(running[k], self.frames.min(LIFE - 1) * (count / 64));
        }
    }

    /// Sums of the last draw, of each rotation by spawn index and of the frames left on each
    /// running tween by spawn index and kind.
    fn checksum(&self, drawn: &[f64], mut element: impl FnMut(usize) -> Element) -> Vec<f64> {
        let mut sums = vec![0.; 3];
        for value in drawn {
            sums[0] += value;
        }
        for i in 0..self.count {
            let element = element(i);
            let [slide, fade, grow, spin] = element.left.map(|left| left.unwrap_or(0.));
            sums[1] += (i + 1) as f64 * element.angle;
            sums[2] += (i + 1) as f64 * (slide + fade * 2. + grow * 3. + spin * 4.);
        }
        sums
    }
}

mod bevy {
    use crate::{Element, Plan};
    use bevy_ecs::prelude::*;

    // What an element holds for life
    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Size {
        w: f64,
        h: f64,
    }
    #[derive(Component)]
    struct Opacity {
        value: f64,
    }
    #[derive(Component)]
    struct Rotation {
        angle: f64,
    }
    #[derive(Component)]
    struct Color {
        r: f64,
        g: f64,
        b: f64,
    }
    #[derive(Component)]
    struct Depth {
        z: f64,
    }

    // A tween holds its step and the frames it has left. It is stored by entity, which is the
    // storage Bevy has for a component that comes and goes, so a start or a finish moves no row.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Slide {
        dx: f64,
        dy: f64,
        left: f64,
    }
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Fade {
        step: f64,
        left: f64,
    }
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Grow {
        dw: f64,
        dh: f64,
        left: f64,
    }
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Spin {
        step: f64,
        left: f64,
    }

    type Tween<T, U> = QueryState<(Entity, &'static mut T, &'static mut U)>;

    pub struct Sim {
        world: World,
        plan: Plan,
        elements: Vec<Entity>,
        pending: Vec<Entity>,
        drawn: Vec<f64>,
        drawn_count: usize,
        slide: Tween<Position, Slide>,
        fade: Tween<Opacity, Fade>,
        grow: Tween<Size, Grow>,
        spin: Tween<Rotation, Spin>,
        draw: QueryState<(&'static Position, &'static Size, &'static Opacity)>,
    }

    impl Sim {
        /// Every element goes to a buffer, as it would on its way to a renderer.
        fn draw_all(&mut self) {
            let mut count = 0;
            for (position, size, opacity) in self.draw.iter(&self.world) {
                self.drawn[count..count + 5].copy_from_slice(&[
                    position.x,
                    position.y,
                    size.w,
                    size.h,
                    opacity.value,
                ]);
                count += 5;
            }
            self.drawn_count = count;
        }

        fn element(&self, i: usize) -> Element {
            let element = self.world.entity(self.elements[i]);
            let position = element.get::<Position>().unwrap();
            let size = element.get::<Size>().unwrap();
            Element {
                x: position.x,
                y: position.y,
                w: size.w,
                h: size.h,
                opacity: element.get::<Opacity>().unwrap().value,
                angle: element.get::<Rotation>().unwrap().angle,
                g: element.get::<Color>().unwrap().g,
                z: element.get::<Depth>().unwrap().z,
                left: [
                    element.get::<Slide>().map(|tween| tween.left),
                    element.get::<Fade>().map(|tween| tween.left),
                    element.get::<Grow>().map(|tween| tween.left),
                    element.get::<Spin>().map(|tween| tween.left),
                ],
            }
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let mut world = World::new();
            let elements = (0..count)
                .map(|i| {
                    world
                        .spawn((
                            Position {
                                x: i as f64 + 0.5,
                                y: 0.25,
                            },
                            Size { w: 8., h: 4. },
                            Opacity { value: 1. },
                            Rotation { angle: 0. },
                            Color {
                                r: 1.,
                                g: 1.,
                                b: 1.,
                            },
                            Depth { z: 0. },
                        ))
                        .id()
                })
                .collect();
            Self {
                slide: world.query(),
                fade: world.query(),
                grow: world.query(),
                spin: world.query(),
                draw: world.query(),
                world,
                plan: Plan::new(count),
                elements,
                pending: Vec::new(),
                drawn: vec![0.; count * 5],
                drawn_count: 0,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                elements,
                pending,
                slide,
                fade,
                grow,
                spin,
                ..
            } = self;
            plan.start(|[slide, fade, grow, spin]| {
                // Steps are halves, quarters and eighths, which add without rounding in any
                // walk order.
                world.entity_mut(elements[slide]).insert(Slide {
                    dx: 0.5,
                    dy: 0.25,
                    left: 8.,
                });
                world.entity_mut(elements[fade]).insert(Fade {
                    step: 0.125,
                    left: 8.,
                });
                world.entity_mut(elements[grow]).insert(Grow {
                    dw: 0.25,
                    dh: 0.5,
                    left: 8.,
                });
                world.entity_mut(elements[spin]).insert(Spin {
                    step: 0.5,
                    left: 8.,
                });
            });
            // Each kind drives one component of its element and removes itself when it runs out.
            for (element, mut position, mut tween) in slide.iter_mut(world) {
                *position = Position {
                    x: position.x + tween.dx,
                    y: position.y + tween.dy,
                };
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element);
                }
            }
            for element in pending.drain(..) {
                world.entity_mut(element).remove::<Slide>();
            }
            for (element, mut opacity, mut tween) in fade.iter_mut(world) {
                opacity.value += tween.step;
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element);
                }
            }
            for element in pending.drain(..) {
                world.entity_mut(element).remove::<Fade>();
            }
            for (element, mut size, mut tween) in grow.iter_mut(world) {
                *size = Size {
                    w: size.w + tween.dw,
                    h: size.h + tween.dh,
                };
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element);
                }
            }
            for element in pending.drain(..) {
                world.entity_mut(element).remove::<Grow>();
            }
            for (element, mut rotation, mut tween) in spin.iter_mut(world) {
                rotation.angle += tween.step;
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element);
                }
            }
            for element in pending.drain(..) {
                world.entity_mut(element).remove::<Spin>();
            }
            self.draw_all();
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            self.plan
                .checksum(&self.drawn[..self.drawn_count], |i| self.element(i))
        }

        fn check(&mut self) {
            self.draw_all();
            let running = [
                self.world.query::<&Slide>().iter(&self.world).count(),
                self.world.query::<&Fade>().iter(&self.world).count(),
                self.world.query::<&Grow>().iter(&self.world).count(),
                self.world.query::<&Spin>().iter(&self.world).count(),
            ];
            self.plan
                .check(&self.drawn[..self.drawn_count], running, |i| {
                    self.element(i)
                });
        }
    }
}

mod flecs {
    use crate::harness::spawn;
    use crate::{Element, Plan};
    use flecs_ecs::prelude::*;

    // What an element holds for life
    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Size {
        w: f64,
        h: f64,
    }
    #[derive(Component)]
    struct Opacity {
        value: f64,
    }
    #[derive(Component)]
    struct Rotation {
        angle: f64,
    }
    #[derive(Component)]
    struct Color {
        r: f64,
        g: f64,
        b: f64,
    }
    #[derive(Component)]
    struct Depth {
        z: f64,
    }

    // A tween holds its step and the frames it has left.
    #[derive(Component)]
    struct Slide {
        dx: f64,
        dy: f64,
        left: f64,
    }
    #[derive(Component)]
    struct Fade {
        step: f64,
        left: f64,
    }
    #[derive(Component)]
    struct Grow {
        dw: f64,
        dh: f64,
        left: f64,
    }
    #[derive(Component)]
    struct Spin {
        step: f64,
        left: f64,
    }

    type Tween<T, U> = Query<(&'static mut T, &'static mut U)>;

    pub struct Sim {
        plan: Plan,
        elements: Vec<Entity>,
        pending: Vec<Entity>,
        drawn: Vec<f64>,
        drawn_count: usize,
        slide: Tween<Position, Slide>,
        fade: Tween<Opacity, Fade>,
        grow: Tween<Size, Grow>,
        spin: Tween<Rotation, Spin>,
        draw: Query<(&'static Position, &'static Size, &'static Opacity)>,
        world: World,
    }

    impl Sim {
        /// Every element goes to a buffer, as it would on its way to a renderer.
        fn draw_all(&mut self) {
            let mut count = 0;
            self.draw.each(|(position, size, opacity)| {
                self.drawn[count..count + 5].copy_from_slice(&[
                    position.x,
                    position.y,
                    size.w,
                    size.h,
                    opacity.value,
                ]);
                count += 5;
            });
            self.drawn_count = count;
        }

        fn element(&self, i: usize) -> Element {
            let element = self.world.entity_from_id(self.elements[i]);
            let left = element
                .get::<(Option<&Slide>, Option<&Fade>, Option<&Grow>, Option<&Spin>)>(
                    |(slide, fade, grow, spin)| {
                        [
                            slide.map(|tween| tween.left),
                            fade.map(|tween| tween.left),
                            grow.map(|tween| tween.left),
                            spin.map(|tween| tween.left),
                        ]
                    },
                );
            element.get::<(&Position, &Size, &Opacity, &Rotation, &Color, &Depth)>(
                |(position, size, opacity, rotation, color, depth)| Element {
                    x: position.x,
                    y: position.y,
                    w: size.w,
                    h: size.h,
                    opacity: opacity.value,
                    angle: rotation.angle,
                    g: color.g,
                    z: depth.z,
                    left,
                },
            )
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let world = World::new();
            let elements = (0..count)
                .map(|i| {
                    spawn!(
                        world,
                        Position {
                            x: i as f64 + 0.5,
                            y: 0.25,
                        },
                        Size { w: 8., h: 4. },
                        Opacity { value: 1. },
                        Rotation { angle: 0. },
                        Color {
                            r: 1.,
                            g: 1.,
                            b: 1.,
                        },
                        Depth { z: 0. }
                    )
                })
                .collect();
            Self {
                slide: world.query().set_cached().build(),
                fade: world.query().set_cached().build(),
                grow: world.query().set_cached().build(),
                spin: world.query().set_cached().build(),
                draw: world.query().set_cached().build(),
                plan: Plan::new(count),
                elements,
                pending: Vec::new(),
                drawn: vec![0.; count * 5],
                drawn_count: 0,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                elements,
                pending,
                slide,
                fade,
                grow,
                spin,
                ..
            } = self;
            plan.start(|[slide, fade, grow, spin]| {
                // Steps are halves, quarters and eighths, which add without rounding in any
                // walk order.
                world.entity_from_id(elements[slide]).set(Slide {
                    dx: 0.5,
                    dy: 0.25,
                    left: 8.,
                });
                world.entity_from_id(elements[fade]).set(Fade {
                    step: 0.125,
                    left: 8.,
                });
                world.entity_from_id(elements[grow]).set(Grow {
                    dw: 0.25,
                    dh: 0.5,
                    left: 8.,
                });
                world.entity_from_id(elements[spin]).set(Spin {
                    step: 0.5,
                    left: 8.,
                });
            });
            // Each kind drives one component of its element and removes itself when it runs out.
            slide.each_entity(|element, (position, tween)| {
                position.x += tween.dx;
                position.y += tween.dy;
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element.id());
                }
            });
            for element in pending.drain(..) {
                world.entity_from_id(element).remove(Slide::id());
            }
            fade.each_entity(|element, (opacity, tween)| {
                opacity.value += tween.step;
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element.id());
                }
            });
            for element in pending.drain(..) {
                world.entity_from_id(element).remove(Fade::id());
            }
            grow.each_entity(|element, (size, tween)| {
                size.w += tween.dw;
                size.h += tween.dh;
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element.id());
                }
            });
            for element in pending.drain(..) {
                world.entity_from_id(element).remove(Grow::id());
            }
            spin.each_entity(|element, (rotation, tween)| {
                rotation.angle += tween.step;
                tween.left -= 1.;
                if tween.left == 0. {
                    pending.push(element.id());
                }
            });
            for element in pending.drain(..) {
                world.entity_from_id(element).remove(Spin::id());
            }
            self.draw_all();
        }

        fn checksum(&mut self) -> Vec<f64> {
            self.plan
                .checksum(&self.drawn[..self.drawn_count], |i| self.element(i))
        }

        fn check(&mut self) {
            self.draw_all();
            let running = [
                self.world.new_query::<&Slide>().count() as usize,
                self.world.new_query::<&Fade>().count() as usize,
                self.world.new_query::<&Grow>().count() as usize,
                self.world.new_query::<&Spin>().count() as usize,
            ];
            self.plan
                .check(&self.drawn[..self.drawn_count], running, |i| {
                    self.element(i)
                });
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
