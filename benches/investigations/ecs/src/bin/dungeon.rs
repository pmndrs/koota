#![allow(dead_code)]
//! scenarios/dungeon. Variants: `plain`, `static level flags`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, _| None,
    decimals: None,
};

/// What an entity is made of for life.
struct Kind {
    role: usize,
    behavior: usize,
    moves: bool,
    mesh: bool,
    /// One bit per level flag.
    flags: u32,
}

/// The side of the frame that no engine owns: which entities are outlined and inspected.
struct Plan {
    count: usize,
    level_flags: bool,
    has_velocity: Vec<bool>,
    has_mesh: Vec<bool>,
    highlighted: Vec<bool>,
    frames: usize,
    moves: f64,
    outline_sum: f64,
    inspect_sum: f64,
}

/// What a check reads of one entity.
struct Seen {
    position: [f64; 2],
    transform: [f64; 2],
    mesh: Option<[f64; 2]>,
    highlighted: bool,
}

impl Plan {
    fn new(count: usize, variant: &str) -> Self {
        let mut plan = Self {
            count,
            level_flags: variant == "static level flags",
            has_velocity: Vec::new(),
            has_mesh: Vec::new(),
            highlighted: vec![false; count],
            frames: 0,
            moves: 0.,
            outline_sum: 0.,
            inspect_sum: 0.,
        };
        plan.has_velocity = (0..count).map(|i| plan.kind(i).moves).collect();
        plan.has_mesh = (0..count).map(|i| plan.kind(i).mesh).collect();
        // The outlines of the frame before the first one, so every frame swaps an equal count.
        for i in 0..count / 64 {
            let index = plan.outlined(-1, i);
            plan.highlighted[index] = true;
        }
        plan
    }

    /// 5 roles and 4 behaviors make 20 kinds. 12 of them move and 10 carry a mesh.
    fn kind(&self, index: usize) -> Kind {
        let role = index % 5;
        let behavior = index / 5 % 4;
        let kind = role * 4 + behavior;
        Kind {
            role,
            behavior,
            moves: kind % 5 < 3,
            mesh: kind & 1 == 0,
            flags: if self.level_flags {
                (harness::imul(index + 1, 0x9e3779b1) >> 20) & 15
            } else {
                0
            },
        }
    }

    /// Entity `i` of those frame `f` outlines.
    fn outlined(&self, f: isize, i: usize) -> usize {
        let mask = self.count - 1;
        ((harness::wrap(f * (self.count / 64) as isize, mask) + i) * 1365) & mask
    }

    /// Starts a frame and returns its number.
    fn advance(&mut self) -> isize {
        let f = self.frames;
        self.frames = (f + 1) & (self.count - 1);
        f as isize
    }

    /// The entities that lose and gain the outline this frame, in pairs.
    fn rehighlight(&mut self, f: isize, mut swap: impl FnMut(usize, usize)) {
        for i in 0..self.count / 64 {
            let leaving = self.outlined(f - 1, i);
            let entering = self.outlined(f, i);
            self.highlighted[leaving] = false;
            self.highlighted[entering] = true;
            swap(leaving, entering);
        }
    }

    /// The entities read by handle this frame.
    fn inspect(&self, mut read: impl FnMut(usize)) {
        let mask = self.count - 1;
        let base = (self.frames * (self.count / 16)) & mask;
        for i in 0..self.count / 16 {
            read(((base + i) * 2731) & mask);
        }
    }

    fn checksum(&self, mut see: impl FnMut(usize) -> Seen) -> Vec<f64> {
        let mut sums = vec![self.outline_sum, self.inspect_sum, 0., 0.];
        for i in 0..self.count {
            let entity = see(i);
            sums[2] += entity.position[0];
            if let Some(mesh) = entity.mesh {
                sums[3] += mesh[0];
            }
        }
        sums
    }

    /// Compares the world with what the frames must have left. `outlined` is how many entities
    /// hold the outline.
    fn check(&self, outlined: usize, mut see: impl FnMut(usize) -> Seen) {
        let mut expected_outline = 0.;
        for i in 0..self.count {
            let entity = see(i);
            let expected = [
                i as f64
                    + 0.5
                    + if self.has_velocity[i] {
                        self.moves * 0.5
                    } else {
                        0.
                    },
                0.25 + if self.has_velocity[i] {
                    self.moves * 0.25
                } else {
                    0.
                },
            ];
            assert_eq!(entity.position, expected);
            assert_eq!(entity.transform, expected);
            assert_eq!(entity.mesh, self.has_mesh[i].then_some(expected));
            assert_eq!(entity.highlighted, self.highlighted[i]);
            if self.highlighted[i] {
                expected_outline += expected[0];
            }
        }
        assert_eq!(self.outline_sum, expected_outline);
        assert_eq!(outlined, self.count / 64);
        assert!(self.inspect_sum.is_finite());
    }
}

mod bevy {
    use crate::{Kind, Plan, Seen};
    use bevy_ecs::bundle::BundleScratch;
    use bevy_ecs::prelude::*;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Transform {
        pos: [f64; 3],
        scale: f64,
    }
    #[derive(Component)]
    struct Mesh {
        px: f64,
        py: f64,
        visible: bool,
    }

    #[derive(Component)]
    struct Health(f64);
    #[derive(Component)]
    struct Damage(f64);
    #[derive(Component)]
    struct Armor(f64);
    #[derive(Component)]
    struct Mana(f64);
    #[derive(Component)]
    struct Loot(f64);

    #[derive(Component)]
    struct Patrol(f64);
    #[derive(Component)]
    struct Guard(f64);
    #[derive(Component)]
    struct Hazard(f64);
    #[derive(Component)]
    struct Prop(f64);

    #[derive(Component)]
    struct Spark(f64);
    /// The outline moves every frame, so it uses the storage Bevy has for components that are
    /// added and removed often.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Highlighted;

    #[derive(Component)]
    struct CastsShadow;
    #[derive(Component)]
    struct Flammable;
    #[derive(Component)]
    struct BlocksLight;
    #[derive(Component)]
    struct Climbable;

    pub struct Sim {
        world: World,
        plan: Plan,
        entities: Vec<Entity>,
        spark: Entity,
        advance: QueryState<(&'static mut Position, &'static Velocity)>,
        place: QueryState<(&'static Position, &'static mut Transform)>,
        render: QueryState<(&'static Position, &'static mut Mesh)>,
        outlined: QueryState<&'static Position, With<Highlighted>>,
        inspected: QueryState<(&'static Transform, Has<Highlighted>)>,
        meshes: QueryState<&'static Mesh>,
    }

    /// Spawns an entity of one of the 20 kinds, with its level flags, as one bundle.
    fn spawn(world: &mut World, index: usize, kind: &Kind) -> Entity {
        let x = index as f64 + 0.5;
        let mut scratch = BundleScratch::default();
        let mut bundle = scratch.writer();
        // SAFETY: the components are registered in the world that holds the entity.
        unsafe {
            let components = &mut world.components_registrator();
            bundle.push_component(components, Position { x, y: 0.25 });
            bundle.push_component(
                components,
                Transform {
                    pos: [x, 0.25, 0.],
                    scale: 1.,
                },
            );
            match kind.role {
                0 => bundle.push_component(components, Health(100.)),
                1 => bundle.push_component(components, Damage(10.)),
                2 => bundle.push_component(components, Armor(5.)),
                3 => bundle.push_component(components, Mana(50.)),
                _ => bundle.push_component(components, Loot(1.)),
            }
            match kind.behavior {
                0 => bundle.push_component(components, Patrol(4.)),
                1 => bundle.push_component(components, Guard(2.)),
                2 => bundle.push_component(components, Hazard(5.)),
                _ => bundle.push_component(components, Prop(1.)),
            }
            if kind.moves {
                bundle.push_component(components, Velocity { x: 0.5, y: 0.25 });
            }
            if kind.mesh {
                bundle.push_component(
                    components,
                    Mesh {
                        px: x,
                        py: 0.25,
                        visible: true,
                    },
                );
            }
            if kind.flags & 1 != 0 {
                bundle.push_component(components, CastsShadow);
            }
            if kind.flags & 2 != 0 {
                bundle.push_component(components, Flammable);
            }
            if kind.flags & 4 != 0 {
                bundle.push_component(components, BlocksLight);
            }
            if kind.flags & 8 != 0 {
                bundle.push_component(components, Climbable);
            }
            let mut entity = world.spawn_empty();
            bundle.write(&mut entity);
            entity.id()
        }
    }

    fn see(world: &World, entity: Entity) -> Seen {
        let entity = world.entity(entity);
        let position = entity.get::<Position>().unwrap();
        let transform = entity.get::<Transform>().unwrap();
        Seen {
            position: [position.x, position.y],
            transform: [transform.pos[0], transform.pos[1]],
            mesh: entity.get::<Mesh>().map(|mesh| [mesh.px, mesh.py]),
            highlighted: entity.contains::<Highlighted>(),
        }
    }

    impl Sim {
        fn update_world(&mut self) {
            let Self {
                world,
                plan,
                entities,
                spark,
                ..
            } = self;
            let f = plan.advance();
            world.despawn(*spark);
            *spark = world.spawn(Spark(1.)).id();
            plan.rehighlight(f, |leaving, entering| {
                world.entity_mut(entities[leaving]).remove::<Highlighted>();
                world.entity_mut(entities[entering]).insert(Highlighted);
            });
        }

        fn simulate(&mut self) {
            self.advance
                .iter_mut(&mut self.world)
                .for_each(|(mut position, velocity)| {
                    // One borrow of each component, so its change is recorded once.
                    let position = &mut *position;
                    position.x += velocity.x;
                    position.y += velocity.y;
                });
            self.plan.moves += 1.;
            self.place
                .iter_mut(&mut self.world)
                .for_each(|(position, mut transform)| {
                    let transform = &mut *transform;
                    transform.pos[0] = position.x;
                    transform.pos[1] = position.y;
                });
            self.render
                .iter_mut(&mut self.world)
                .for_each(|(position, mut mesh)| {
                    let mesh = &mut *mesh;
                    mesh.px = position.x;
                    mesh.py = position.y;
                });
        }

        fn draw_outlines(&mut self) {
            self.plan.outline_sum = 0.;
            self.outlined.iter(&self.world).for_each(|position| {
                self.plan.outline_sum += position.x;
            });
        }

        fn inspect(&mut self) {
            let Self {
                world,
                plan,
                entities,
                inspected,
                meshes,
                ..
            } = self;
            // A system reads other entities through its queries.
            let inspected = inspected.query(world);
            let meshes = meshes.query(world);
            let mut sum = 0.;
            plan.inspect(|index| {
                let (transform, highlighted) = inspected.get(entities[index]).unwrap();
                sum += transform.pos[0];
                if plan.has_mesh[index] {
                    sum += meshes.get(entities[index]).unwrap().px;
                }
                if highlighted {
                    sum += 1.;
                }
            });
            plan.inspect_sum = sum;
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let mut world = World::new();
            let plan = Plan::new(count, variant);
            let entities: Vec<Entity> = (0..count)
                .map(|i| spawn(&mut world, i, &plan.kind(i)))
                .collect();
            for i in 0..count {
                if plan.highlighted[i] {
                    world.entity_mut(entities[i]).insert(Highlighted);
                }
            }
            Self {
                spark: world.spawn(Spark(1.)).id(),
                advance: world.query(),
                place: world.query(),
                render: world.query(),
                outlined: world.query_filtered(),
                inspected: world.query(),
                meshes: world.query(),
                world,
                plan,
                entities,
            }
        }

        fn frame(&mut self) {
            self.update_world();
            self.simulate();
            self.draw_outlines();
            self.inspect();
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let Self {
                world,
                plan,
                entities,
                ..
            } = self;
            plan.checksum(|i| see(world, entities[i]))
        }

        fn check(&mut self) {
            self.draw_outlines();
            let Self {
                world,
                plan,
                entities,
                ..
            } = self;
            let outlined = world
                .query_filtered::<(), With<Highlighted>>()
                .iter(world)
                .count();
            plan.check(outlined, |i| see(world, entities[i]));
        }
    }
}

mod flecs {
    use crate::{Kind, Plan, Seen};
    use flecs_ecs::prelude::*;

    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    #[derive(Component, Clone)]
    struct Transform {
        pos: [f64; 3],
        scale: f64,
    }
    #[derive(Component, Clone)]
    struct Mesh {
        px: f64,
        py: f64,
        visible: bool,
    }

    #[derive(Component)]
    struct Health(f64);
    #[derive(Component)]
    struct Damage(f64);
    #[derive(Component)]
    struct Armor(f64);
    #[derive(Component)]
    struct Mana(f64);
    #[derive(Component)]
    struct Loot(f64);

    #[derive(Component)]
    struct Patrol(f64);
    #[derive(Component)]
    struct Guard(f64);
    #[derive(Component)]
    struct Hazard(f64);
    #[derive(Component)]
    struct Prop(f64);

    #[derive(Component)]
    struct Spark(f64);
    /// The outline moves every frame and few entities hold it, so it stays out of the tables and
    /// moving it moves no row.
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Highlighted;

    #[derive(Component)]
    struct CastsShadow;
    #[derive(Component)]
    struct Flammable;
    #[derive(Component)]
    struct BlocksLight;
    #[derive(Component)]
    struct Climbable;

    pub struct Sim {
        plan: Plan,
        entities: Vec<Entity>,
        spark: Entity,
        advance: Query<(&'static mut Position, &'static Velocity)>,
        place: Query<(&'static Position, &'static mut Transform)>,
        render: Query<(&'static Position, &'static mut Mesh)>,
        outlined: Query<()>,
        world: World,
    }

    fn spawn(world: &World, index: usize, kind: &Kind) -> Entity {
        let x = index as f64 + 0.5;
        // What is set on an entity while changes are deferred reaches its table in one step.
        world.defer_begin();
        let entity = world.entity().set(Position { x, y: 0.25 }).set(Transform {
            pos: [x, 0.25, 0.],
            scale: 1.,
        });
        match kind.role {
            0 => entity.set(Health(100.)),
            1 => entity.set(Damage(10.)),
            2 => entity.set(Armor(5.)),
            3 => entity.set(Mana(50.)),
            _ => entity.set(Loot(1.)),
        };
        match kind.behavior {
            0 => entity.set(Patrol(4.)),
            1 => entity.set(Guard(2.)),
            2 => entity.set(Hazard(5.)),
            _ => entity.set(Prop(1.)),
        };
        if kind.moves {
            entity.set(Velocity { x: 0.5, y: 0.25 });
        }
        if kind.mesh {
            entity.set(Mesh {
                px: x,
                py: 0.25,
                visible: true,
            });
        }
        if kind.flags & 1 != 0 {
            entity.add(CastsShadow::id());
        }
        if kind.flags & 2 != 0 {
            entity.add(Flammable::id());
        }
        if kind.flags & 4 != 0 {
            entity.add(BlocksLight::id());
        }
        if kind.flags & 8 != 0 {
            entity.add(Climbable::id());
        }
        world.defer_end();
        entity.id()
    }

    fn see(world: &World, entity: Entity) -> Seen {
        let entity = world.entity_from_id(entity);
        entity.get::<(&Position, &Transform, Option<&Mesh>)>(|(position, transform, mesh)| Seen {
            position: [position.x, position.y],
            transform: [transform.pos[0], transform.pos[1]],
            mesh: mesh.map(|mesh| [mesh.px, mesh.py]),
            highlighted: entity.has(Highlighted::id()),
        })
    }

    impl Sim {
        fn update_world(&mut self) {
            let Self {
                world,
                plan,
                entities,
                spark,
                ..
            } = self;
            let f = plan.advance();
            world.entity_from_id(*spark).destruct();
            *spark = world.entity().set(Spark(1.)).id();
            plan.rehighlight(f, |leaving, entering| {
                world
                    .entity_from_id(entities[leaving])
                    .remove(Highlighted::id());
                world
                    .entity_from_id(entities[entering])
                    .add(Highlighted::id());
            });
        }

        fn simulate(&mut self) {
            self.advance.each(|(position, velocity)| {
                position.x += velocity.x;
                position.y += velocity.y;
            });
            self.plan.moves += 1.;
            self.place.each(|(position, transform)| {
                transform.pos[0] = position.x;
                transform.pos[1] = position.y;
            });
            self.render.each(|(position, mesh)| {
                mesh.px = position.x;
                mesh.py = position.y;
            });
        }

        fn draw_outlines(&mut self) {
            let mut sum = 0.;
            self.outlined.run(|mut it| {
                while it.next() {
                    let position = it.field::<Position>(1);
                    for row in it.iter() {
                        sum += position[row].x;
                    }
                }
            });
            self.plan.outline_sum = sum;
        }

        fn inspect(&mut self) {
            let Self {
                world,
                plan,
                entities,
                ..
            } = self;
            let mut sum = 0.;
            plan.inspect(|index| {
                let entity = world.entity_from_id(entities[index]);
                sum += entity.cloned::<&Transform>().pos[0];
                if plan.has_mesh[index] {
                    sum += entity.cloned::<&Mesh>().px;
                }
                if entity.has(Highlighted::id()) {
                    sum += 1.;
                }
            });
            plan.inspect_sum = sum;
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let world = World::new();
            let plan = Plan::new(count, variant);
            let entities: Vec<Entity> = (0..count)
                .map(|i| spawn(&world, i, &plan.kind(i)))
                .collect();
            for i in 0..count {
                if plan.highlighted[i] {
                    world.entity_from_id(entities[i]).add(Highlighted::id());
                }
            }
            Self {
                spark: world.entity().set(Spark(1.)).id(),
                advance: world.query().set_cached().build(),
                place: world.query().set_cached().build(),
                render: world.query().set_cached().build(),
                // The outline comes first and the query is not cached, so the walk starts from the
                // few entities that hold it. A cached query tests every entity with a position.
                outlined: world
                    .query()
                    .with(Highlighted::id())
                    .with(Position::id())
                    .build(),
                plan,
                entities,
                world,
            }
        }

        fn frame(&mut self) {
            self.update_world();
            self.simulate();
            self.draw_outlines();
            self.inspect();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let Self {
                world,
                plan,
                entities,
                ..
            } = self;
            plan.checksum(|i| see(world, entities[i]))
        }

        fn check(&mut self) {
            self.draw_outlines();
            let Self {
                world,
                plan,
                entities,
                ..
            } = self;
            let outlined = world.query::<()>().with(Highlighted::id()).build().count() as usize;
            plan.check(outlined, |i| see(world, entities[i]));
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
