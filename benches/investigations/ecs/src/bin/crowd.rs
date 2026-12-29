#![allow(dead_code)]
//! scenarios/crowd. Variant: `automatic`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 256,
    pinned: |_, _| None,
    decimals: None,
};

/// The side of the frame that no engine owns: which flags change and what the walks must find.
struct Plan {
    count: usize,
    state_of: Vec<usize>,
    selected: Vec<bool>,
    grounded: Vec<bool>,
    visible: Vec<bool>,
    /// One bit per status effect.
    afflicted: Vec<u8>,
    /// How many agents each flagged walk reaches, kept up to date as the flags change.
    fleeing: f64,
    watchful: f64,
    expected: [f64; 2],
    frames: usize,
    moves: f64,
}

/// What a check reads of one agent.
struct Seen {
    x: f64,
    flags: [bool; 10],
    health: f64,
    stamina: f64,
    fatigue: f64,
    awareness: f64,
}

impl Plan {
    fn new(count: usize) -> Self {
        let mix = |i: usize| harness::imul(i + 1, 0x9e3779b1);
        let mut plan = Self {
            count,
            state_of: (0..count).map(|i| (mix(i) >> 8) as usize % 3).collect(),
            selected: vec![false; count],
            grounded: (0..count).map(|i| (mix(i) >> 20) & 1 == 1).collect(),
            visible: vec![false; count],
            afflicted: (0..count).map(|i| ((mix(i) >> 21) & 15) as u8).collect(),
            fleeing: 0.,
            watchful: 0.,
            expected: [0.; 2],
            frames: 0,
            moves: 0.,
        };
        // What the frames before the first one would have left behind, so every frame undoes one.
        for i in 0..count / 64 {
            let index = plan.pick(-1, 64, i, 1365);
            plan.selected[index] = true;
        }
        for i in count / 4..count {
            plan.visible[(i * 683) & (count - 1)] = true;
        }
        for i in 0..count {
            if plan.state_of[i] == 2 {
                plan.fleeing += 1.;
            }
            if plan.state_of[i] == 1 && !plan.selected[i] {
                plan.watchful += 1.;
            }
        }
        plan
    }

    /// Agent `i` of the share that frame `f` changes. An odd stride visits every agent in an
    /// order unlike the spawn order.
    fn pick(&self, f: isize, share: usize, i: usize, stride: usize) -> usize {
        let mask = self.count - 1;
        ((harness::wrap(f * (self.count / share) as isize, mask) + i) * stride) & mask
    }

    /// The flags agent `index` holds, from the mirrors. A flag is known by its place in the order
    /// the scenario lists them: three states, selected, grounded, visible and four status effects.
    fn flags_of(&self, index: usize) -> [bool; 10] {
        let mut flags = [false; 10];
        flags[self.state_of[index]] = true;
        flags[3] = self.selected[index];
        flags[4] = self.grounded[index];
        flags[5] = self.visible[index];
        for k in 0..4 {
            flags[6 + k] = (self.afflicted[index] >> k) & 1 == 1;
        }
        flags
    }

    /// The flags agent `index` is given right after its spawn, which are grounded and its effects.
    fn first_flags(&self, index: usize) -> impl Iterator<Item = usize> + use<> {
        let flags = self.flags_of(index);
        [4, 6, 7, 8, 9].into_iter().filter(move |&flag| flags[flag])
    }

    /// The selections and then the visible tags that are given once every agent is alive, each as
    /// an agent and a flag.
    fn later_flags(&self) -> impl Iterator<Item = (usize, usize)> + '_ {
        let selected = (0..self.count / 64).map(|i| (self.pick(-1, 64, i, 1365), 3));
        let visible = (self.count / 4..self.count).map(|i| ((i * 683) & (self.count - 1), 5));
        selected.chain(visible)
    }

    /// The flag changes of a frame, each as an agent, a flag and whether the agent gains it.
    fn change_flags(&mut self, mut set: impl FnMut(usize, usize, bool)) {
        let f = self.frames as isize;
        self.frames = (self.frames + 1) & (self.count - 1);
        for i in 0..self.count / 32 {
            let index = self.pick(f, 32, i, 2731);
            let current = self.state_of[index];
            let next = if current == 2 { 0 } else { current + 1 };
            set(index, current, false);
            set(index, next, true);
            self.state_of[index] = next;
            if current == 2 {
                self.fleeing -= 1.;
            } else if next == 2 {
                self.fleeing += 1.;
            }
            if !self.selected[index] {
                if current == 1 {
                    self.watchful -= 1.;
                } else if next == 1 {
                    self.watchful += 1.;
                }
            }
        }
        for i in 0..self.count / 64 {
            let leaving = self.pick(f - 1, 64, i, 1365);
            let entering = self.pick(f, 64, i, 1365);
            set(leaving, 3, false);
            self.selected[leaving] = false;
            if self.state_of[leaving] == 1 {
                self.watchful += 1.;
            }
            set(entering, 3, true);
            self.selected[entering] = true;
            if self.state_of[entering] == 1 {
                self.watchful -= 1.;
            }
        }
        for i in 0..self.count / 64 {
            let index = self.pick(f, 64, i, 3277);
            self.grounded[index] = !self.grounded[index];
            set(index, 4, self.grounded[index]);
        }
        // Each effect goes its own way through the agents, so they combine freely.
        for k in 0..4 {
            for i in 0..self.count / 64 {
                let index = self.pick(f, 64, i, 1171 + 706 * k);
                self.afflicted[index] ^= 1 << k;
                set(index, 6 + k, (self.afflicted[index] >> k) & 1 == 1);
            }
        }
        // An agent stays visible for 48 frames, so three in four are visible at any time.
        for i in 0..self.count / 64 {
            let leaving = self.pick(f - 48, 64, i, 683);
            let entering = self.pick(f, 64, i, 683);
            set(leaving, 5, false);
            self.visible[leaving] = false;
            set(entering, 5, true);
            self.visible[entering] = true;
        }
    }

    /// What the flagged walks of a frame must have added to the traits.
    fn expect_walks(&mut self) {
        self.expected[0] += self.fleeing;
        self.expected[1] += self.watchful;
    }

    fn checksum(&self, drawn: &[f64], mut see: impl FnMut(usize) -> Seen) -> Vec<f64> {
        let mut sums = vec![0.; 4];
        for value in drawn {
            sums[0] += value;
        }
        for i in 0..self.count {
            let agent = see(i);
            sums[1] += agent.fatigue;
            sums[2] += agent.awareness;
            for k in 0..10 {
                if agent.flags[k] {
                    sums[3] += ((i + 1) << k) as f64;
                }
            }
        }
        sums
    }

    /// Compares the world and one fresh pass of the flagged walks with the flags kept on the side.
    fn check(&self, drawn: &[f64], mut see: impl FnMut(usize) -> Seen) {
        let travelled = self.moves * 0.5;
        let mut expected_drawn = 0.;
        let mut visible_count = 0;
        let mut fatigue = 0.;
        let mut awareness = 0.;
        for i in 0..self.count {
            let agent = see(i);
            let x = i as f64 + 0.5 + travelled;
            assert_eq!(agent.x, x);
            assert_eq!(agent.flags, self.flags_of(i));
            assert_eq!(agent.health, 100.);
            assert_eq!(agent.stamina, 1.);
            if self.visible[i] {
                visible_count += 1;
                expected_drawn += x + 0.25 + self.moves * 0.25;
            }
            fatigue += agent.fatigue;
            awareness += agent.awareness;
        }
        let mut drawn_sum = 0.;
        for value in drawn {
            drawn_sum += value;
        }
        assert_eq!(visible_count, self.count * 3 / 4);
        assert_eq!(drawn.len(), 2 * visible_count);
        assert_eq!(drawn_sum, expected_drawn);
        // Each walk adds three quarters to every fleeing agent and one to every watchful one.
        assert_eq!(fatigue, self.expected[0] * 0.75);
        assert_eq!(awareness, self.expected[1]);
    }
}

mod bevy {
    use crate::{Plan, Seen};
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
    struct Fatigue(f64);
    #[derive(Component)]
    struct Awareness(f64);
    #[derive(Component)]
    struct Health(f64);
    #[derive(Component)]
    struct Stamina(f64);

    // The flags change every frame, so they use the storage Bevy has for components that are
    // added and removed often.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsIdle;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsAlert;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsFleeing;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsSelected;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsGrounded;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct IsVisible;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Effect0;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Effect1;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Effect2;
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Effect3;

    pub struct Sim {
        world: World,
        plan: Plan,
        agents: Vec<Entity>,
        all: QueryState<(&'static mut Position, &'static Velocity)>,
        visible: QueryState<&'static Position, With<IsVisible>>,
        fleeing: QueryState<(&'static Velocity, &'static mut Fatigue), With<IsFleeing>>,
        watchful: QueryState<&'static mut Awareness, (With<IsAlert>, Without<IsSelected>)>,
        drawn: Vec<f64>,
        drawn_count: usize,
    }

    fn set(world: &mut World, agent: Entity, flag: usize, on: bool) {
        fn put<T: Component>(mut agent: EntityWorldMut, tag: T, on: bool) {
            if on {
                agent.insert(tag);
            } else {
                agent.remove::<T>();
            }
        }
        let agent = world.entity_mut(agent);
        match flag {
            0 => put(agent, IsIdle, on),
            1 => put(agent, IsAlert, on),
            2 => put(agent, IsFleeing, on),
            3 => put(agent, IsSelected, on),
            4 => put(agent, IsGrounded, on),
            5 => put(agent, IsVisible, on),
            6 => put(agent, Effect0, on),
            7 => put(agent, Effect1, on),
            8 => put(agent, Effect2, on),
            _ => put(agent, Effect3, on),
        }
    }

    fn see(world: &World, agent: Entity) -> Seen {
        let agent = world.entity(agent);
        Seen {
            x: agent.get::<Position>().unwrap().x,
            flags: [
                agent.contains::<IsIdle>(),
                agent.contains::<IsAlert>(),
                agent.contains::<IsFleeing>(),
                agent.contains::<IsSelected>(),
                agent.contains::<IsGrounded>(),
                agent.contains::<IsVisible>(),
                agent.contains::<Effect0>(),
                agent.contains::<Effect1>(),
                agent.contains::<Effect2>(),
                agent.contains::<Effect3>(),
            ],
            health: agent.get::<Health>().unwrap().0,
            stamina: agent.get::<Stamina>().unwrap().0,
            fatigue: agent.get::<Fatigue>().unwrap().0,
            awareness: agent.get::<Awareness>().unwrap().0,
        }
    }

    impl Sim {
        fn move_all(&mut self) {
            for (mut position, velocity) in self.all.iter_mut(&mut self.world) {
                *position = Position {
                    x: position.x + velocity.x,
                    y: position.y + velocity.y,
                };
            }
            self.plan.moves += 1.;
        }

        fn walk_flagged(&mut self) {
            // The visible agents go to a buffer, as they would on their way to a renderer.
            self.drawn_count = 0;
            for position in self.visible.iter(&self.world) {
                self.drawn[self.drawn_count] = position.x;
                self.drawn[self.drawn_count + 1] = position.y;
                self.drawn_count += 2;
            }
            for (velocity, mut fatigue) in self.fleeing.iter_mut(&mut self.world) {
                fatigue.0 += velocity.x + velocity.y;
            }
            for mut awareness in self.watchful.iter_mut(&mut self.world) {
                awareness.0 += 1.;
            }
            self.plan.expect_walks();
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let mut world = World::new();
            let plan = Plan::new(count);
            let agents: Vec<Entity> = (0..count)
                .map(|i| {
                    let data = (
                        Position {
                            x: i as f64 + 0.5,
                            y: 0.25,
                        },
                        Velocity { x: 0.5, y: 0.25 },
                        Fatigue(0.),
                        Awareness(0.),
                        Health(100.),
                        Stamina(1.),
                    );
                    let agent = match plan.state_of[i] {
                        0 => world.spawn((data, IsIdle)).id(),
                        1 => world.spawn((data, IsAlert)).id(),
                        _ => world.spawn((data, IsFleeing)).id(),
                    };
                    for flag in plan.first_flags(i) {
                        set(&mut world, agent, flag, true);
                    }
                    agent
                })
                .collect();
            for (index, flag) in plan.later_flags() {
                set(&mut world, agents[index], flag, true);
            }
            Self {
                all: world.query(),
                visible: world.query_filtered(),
                fleeing: world.query_filtered(),
                watchful: world.query_filtered(),
                world,
                plan,
                agents,
                drawn: vec![0.; count * 2],
                drawn_count: 0,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                agents,
                ..
            } = self;
            plan.change_flags(|index, flag, on| set(world, agents[index], flag, on));
            self.move_all();
            self.walk_flagged();
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let Self {
                world,
                plan,
                agents,
                drawn,
                drawn_count,
                ..
            } = self;
            plan.checksum(&drawn[..*drawn_count], |i| see(world, agents[i]))
        }

        fn check(&mut self) {
            self.walk_flagged();
            let Self {
                world,
                plan,
                agents,
                drawn,
                drawn_count,
                ..
            } = self;
            plan.check(&drawn[..*drawn_count], |i| see(world, agents[i]));
        }
    }
}

mod flecs {
    use crate::harness::spawn;
    use crate::{Plan, Seen};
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
    #[derive(Component)]
    struct Fatigue(f64);
    #[derive(Component)]
    struct Awareness(f64);
    #[derive(Component)]
    struct Health(f64);
    #[derive(Component)]
    struct Stamina(f64);

    // The flags that pick no walk stay out of the tables, so changing one moves no row. The others
    // stay in tables, where a cached query finds them.
    #[derive(Component)]
    struct IsIdle;
    #[derive(Component)]
    struct IsAlert;
    #[derive(Component)]
    struct IsFleeing;
    #[derive(Component)]
    struct IsSelected;
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct IsGrounded;
    #[derive(Component)]
    struct IsVisible;
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Effect0;
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Effect1;
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Effect2;
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Effect3;

    pub struct Sim {
        plan: Plan,
        agents: Vec<Entity>,
        flags: [Entity; 10],
        all: Query<(&'static mut Position, &'static Velocity)>,
        visible: Query<&'static Position>,
        fleeing: Query<(&'static Velocity, &'static mut Fatigue)>,
        watchful: Query<&'static mut Awareness>,
        drawn: Vec<f64>,
        drawn_count: usize,
        world: World,
    }

    fn set(world: &World, agent: Entity, flag: Entity, on: bool) {
        let agent = world.entity_from_id(agent);
        if on {
            agent.add(flag);
        } else {
            agent.remove(flag);
        }
    }

    fn see(world: &World, flags: &[Entity; 10], agent: Entity) -> Seen {
        let agent = world.entity_from_id(agent);
        agent.get::<(&Position, &Health, &Stamina, &Fatigue, &Awareness)>(
            |(position, health, stamina, fatigue, awareness)| Seen {
                x: position.x,
                flags: flags.map(|flag| agent.has(flag)),
                health: health.0,
                stamina: stamina.0,
                fatigue: fatigue.0,
                awareness: awareness.0,
            },
        )
    }

    impl Sim {
        fn move_all(&mut self) {
            self.all.each(|(position, velocity)| {
                position.x += velocity.x;
                position.y += velocity.y;
            });
            self.plan.moves += 1.;
        }

        fn walk_flagged(&mut self) {
            let Self {
                plan,
                visible,
                fleeing,
                watchful,
                drawn,
                drawn_count,
                ..
            } = self;
            // The visible agents go to a buffer, as they would on their way to a renderer.
            *drawn_count = 0;
            visible.each(|position| {
                drawn[*drawn_count] = position.x;
                drawn[*drawn_count + 1] = position.y;
                *drawn_count += 2;
            });
            fleeing.each(|(velocity, fatigue)| fatigue.0 += velocity.x + velocity.y);
            watchful.each(|awareness| awareness.0 += 1.);
            plan.expect_walks();
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, _: &str) -> Self {
            let world = World::new();
            let flags = [
                world.component_id::<IsIdle>(),
                world.component_id::<IsAlert>(),
                world.component_id::<IsFleeing>(),
                world.component_id::<IsSelected>(),
                world.component_id::<IsGrounded>(),
                world.component_id::<IsVisible>(),
                world.component_id::<Effect0>(),
                world.component_id::<Effect1>(),
                world.component_id::<Effect2>(),
                world.component_id::<Effect3>(),
            ];
            let plan = Plan::new(count);
            let agents: Vec<Entity> = (0..count)
                .map(|i| {
                    let agent = spawn!(
                        world,
                        [flags[plan.state_of[i]]],
                        Position {
                            x: i as f64 + 0.5,
                            y: 0.25
                        },
                        Velocity { x: 0.5, y: 0.25 },
                        Fatigue(0.),
                        Awareness(0.),
                        Health(100.),
                        Stamina(1.)
                    );
                    for flag in plan.first_flags(i) {
                        set(&world, agent, flags[flag], true);
                    }
                    agent
                })
                .collect();
            for (index, flag) in plan.later_flags() {
                set(&world, agents[index], flags[flag], true);
            }
            Self {
                all: world.query().set_cached().build(),
                visible: world.query().with(IsVisible::id()).set_cached().build(),
                fleeing: world.query().with(IsFleeing::id()).set_cached().build(),
                watchful: world
                    .query()
                    .with(IsAlert::id())
                    .without(IsSelected::id())
                    .set_cached()
                    .build(),
                plan,
                agents,
                flags,
                drawn: vec![0.; count * 2],
                drawn_count: 0,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                agents,
                flags,
                ..
            } = self;
            plan.change_flags(|index, flag, on| set(world, agents[index], flags[flag], on));
            self.move_all();
            self.walk_flagged();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let Self {
                world,
                plan,
                agents,
                flags,
                drawn,
                drawn_count,
                ..
            } = self;
            plan.checksum(&drawn[..*drawn_count], |i| see(world, flags, agents[i]))
        }

        fn check(&mut self) {
            self.walk_flagged();
            let Self {
                world,
                plan,
                agents,
                flags,
                drawn,
                drawn_count,
                ..
            } = self;
            plan.check(&drawn[..*drawn_count], |i| see(world, flags, agents[i]));
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
