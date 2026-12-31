#![allow(dead_code)]
//! scenarios/agent-states. Variants: `one kind`, `12 kinds`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 192,
    pinned: |_, _| None,
    decimals: None,
};

/// The side of the frame that no engine owns: which agents change state, selection and target.
struct Plan {
    count: usize,
    state_of: Vec<usize>,
    selected: Vec<bool>,
    frames: usize,
}

impl Plan {
    fn new(count: usize) -> Self {
        let mut plan = Self {
            count,
            state_of: (0..count)
                .map(|i| (harness::imul(i + 1, 0x9e3779b1) >> 8) as usize % 3)
                .collect(),
            selected: vec![false; count],
            frames: 0,
        };
        // What the frame before the first one would have left behind, so every frame undoes one.
        for i in 0..count / 64 {
            let index = plan.pick(-1, 64, i, 1365);
            plan.selected[index] = true;
        }
        plan
    }

    /// The agents that are selected now, which are those the last frame selected.
    fn selecting(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.count / 64).map(|i| self.pick(self.frames as isize - 1, 64, i, 1365))
    }

    /// Agent `i` of the share that frame `f` changes. An odd stride visits every agent in an
    /// order unlike the spawn order.
    fn pick(&self, f: isize, share: usize, i: usize, stride: usize) -> usize {
        let mask = self.count - 1;
        ((harness::wrap(f * (self.count / share) as isize, mask) + i) * stride) & mask
    }

    /// The agent that agent `index` targets while it targets one.
    fn target_of(&self, index: usize) -> usize {
        (index + 1) & (self.count - 1)
    }

    /// The agents that hold a target now, which are those the last frame gave one.
    fn targeting(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.count / 32).map(|i| self.pick(self.frames as isize - 1, 32, i, 3277))
    }

    /// Starts a frame and returns its number.
    fn advance(&mut self) -> isize {
        let f = self.frames;
        self.frames = (f + 1) & (self.count - 1);
        f as isize
    }

    /// The agents that move to their next state this frame, each with the state it leaves.
    fn change_states(&mut self, f: isize, mut change: impl FnMut(usize, usize)) {
        for i in 0..self.count / 16 {
            let index = self.pick(f, 16, i, 2731);
            let current = self.state_of[index];
            self.state_of[index] = if current == 2 { 0 } else { current + 1 };
            change(index, current);
        }
    }

    /// The agents deselected and selected this frame, in pairs.
    fn reselect(&mut self, f: isize, mut swap: impl FnMut(usize, usize)) {
        for i in 0..self.count / 64 {
            let leaving = self.pick(f - 1, 64, i, 1365);
            let entering = self.pick(f, 64, i, 1365);
            self.selected[leaving] = false;
            self.selected[entering] = true;
            swap(leaving, entering);
        }
    }

    /// The agents that drop their target and that take one this frame, in pairs.
    fn retarget(&self, f: isize, mut swap: impl FnMut(usize, usize)) {
        for i in 0..self.count / 32 {
            swap(self.pick(f - 1, 32, i, 3277), self.pick(f, 32, i, 3277));
        }
    }

    /// The agents the three walks of a frame reach, from the mirrors.
    fn expected(&self) -> f64 {
        let mut expected = 0.;
        for i in 0..self.count {
            if self.state_of[i] != 0 && !self.selected[i] {
                expected += 1.;
            }
        }
        for index in self.targeting() {
            if self.state_of[index] != 0 {
                expected += 1.;
            }
        }
        expected
    }
}

mod bevy {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, with_kind};
    use bevy_ecs::prelude::*;

    // The states, the selection and the target change every frame, so they use the storage Bevy
    // has for components that are added and removed often.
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
    #[relationship(relationship_target = TargetedBy)]
    struct Targeting(Entity);
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    #[relationship_target(relationship = Targeting)]
    struct TargetedBy(Vec<Entity>);

    pub struct Sim {
        world: World,
        plan: Plan,
        agents: Vec<Entity>,
        alert: QueryState<(), (With<IsAlert>, Without<IsSelected>)>,
        fleeing: QueryState<(), (With<IsFleeing>, Without<IsSelected>)>,
        targeting: QueryState<(), (With<Targeting>, Without<IsIdle>)>,
        counted: f64,
    }

    /// The index of the state an agent holds, which is one of the three.
    fn state_of(world: &World, agent: Entity) -> usize {
        let agent = world.entity(agent);
        let held = [
            agent.contains::<IsIdle>(),
            agent.contains::<IsAlert>(),
            agent.contains::<IsFleeing>(),
        ];
        assert_eq!(held.iter().filter(|held| **held).count(), 1);
        held.iter().position(|held| *held).unwrap()
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let mut world = World::new();
            let plan = Plan::new(count);
            let agents: Vec<Entity> = (0..count)
                .map(|i| {
                    with_kind!(
                        kind_of(i, kinds),
                        |shape, material| match plan.state_of[i] {
                            0 => world.spawn((IsIdle, shape, material)).id(),
                            1 => world.spawn((IsAlert, shape, material)).id(),
                            _ => world.spawn((IsFleeing, shape, material)).id(),
                        }
                    )
                })
                .collect();
            for index in plan.selecting() {
                world.entity_mut(agents[index]).insert(IsSelected);
            }
            for index in plan.targeting() {
                let target = agents[plan.target_of(index)];
                world.entity_mut(agents[index]).insert(Targeting(target));
            }
            Self {
                alert: world.query_filtered(),
                fleeing: world.query_filtered(),
                targeting: world.query_filtered(),
                world,
                plan,
                agents,
                counted: 0.,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                agents,
                alert,
                fleeing,
                targeting,
                counted,
            } = self;
            let f = plan.advance();
            plan.change_states(f, |index, current| {
                let mut agent = world.entity_mut(agents[index]);
                match current {
                    0 => agent.remove::<IsIdle>().insert(IsAlert),
                    1 => agent.remove::<IsAlert>().insert(IsFleeing),
                    _ => agent.remove::<IsFleeing>().insert(IsIdle),
                };
            });
            plan.reselect(f, |leaving, entering| {
                world.entity_mut(agents[leaving]).remove::<IsSelected>();
                world.entity_mut(agents[entering]).insert(IsSelected);
            });
            plan.retarget(f, |leaving, entering| {
                world.entity_mut(agents[leaving]).remove::<Targeting>();
                let target = agents[plan.target_of(entering)];
                world.entity_mut(agents[entering]).insert(Targeting(target));
            });

            *counted = 0.;
            for _ in alert.iter(world) {
                *counted += 1.;
            }
            for _ in fleeing.iter(world) {
                *counted += 1.;
            }
            for _ in targeting.iter(world) {
                *counted += 1.;
            }
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let Self {
                world,
                agents,
                counted,
                ..
            } = self;
            let selected = world
                .query_filtered::<(), With<IsSelected>>()
                .iter(world)
                .count();
            let targeting = world
                .query_filtered::<(), With<Targeting>>()
                .iter(world)
                .count();
            let mut states = 0.;
            for (i, &agent) in agents.iter().enumerate() {
                states += ((i + 1) * (state_of(world, agent) + 1)) as f64;
            }
            vec![*counted, selected as f64, targeting as f64, states]
        }

        fn check(&mut self) {
            let Self {
                world,
                plan,
                agents,
                counted,
                ..
            } = self;
            let selected = world
                .query_filtered::<(), With<IsSelected>>()
                .iter(world)
                .count();
            assert_eq!(selected, plan.count / 64);
            let targeting = world
                .query_filtered::<(), With<Targeting>>()
                .iter(world)
                .count();
            assert_eq!(targeting, plan.count / 32);
            for (i, &agent) in agents.iter().enumerate() {
                assert_eq!(state_of(world, agent), plan.state_of[i]);
                assert_eq!(
                    world.entity(agent).contains::<IsSelected>(),
                    plan.selected[i]
                );
            }
            for index in plan.targeting() {
                let target = world.get::<Targeting>(agents[index]).unwrap().0;
                assert_eq!(target, agents[plan.target_of(index)]);
            }
            assert_eq!(*counted, plan.expected());
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, spawn, with_kind};
    use flecs_ecs::prelude::*;

    #[derive(Component)]
    struct IsIdle;
    #[derive(Component)]
    struct IsAlert;
    #[derive(Component)]
    struct IsFleeing;
    #[derive(Component)]
    struct IsSelected;
    /// Stays out of the tables, where a pair would make one for every target. A query that starts from
    /// such a pair can miss some, so each one here starts from the state an agent holds.
    #[derive(Component)]
    #[flecs(traits(Exclusive, DontFragment))]
    struct Targeting;

    pub struct Sim {
        plan: Plan,
        agents: Vec<Entity>,
        states: [Entity; 3],
        alert: Query<()>,
        fleeing: Query<()>,
        targeting: Query<()>,
        counted: f64,
        world: World,
    }

    /// The index of the state an agent holds, which is one of the three.
    fn state_of(world: &World, states: &[Entity; 3], agent: Entity) -> usize {
        let held = states.map(|state| world.entity_from_id(agent).has(state));
        assert_eq!(held.iter().filter(|held| **held).count(), 1);
        held.iter().position(|held| *held).unwrap()
    }

    fn targeting_count(world: &World) -> i32 {
        world
            .query::<()>()
            .with(IsIdle::id())
            .or()
            .with(IsAlert::id())
            .or()
            .with(IsFleeing::id())
            .with((Targeting::id(), flecs::Wildcard::id()))
            .build()
            .count()
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let world = World::new();
            let states = [
                world.component_id::<IsIdle>(),
                world.component_id::<IsAlert>(),
                world.component_id::<IsFleeing>(),
            ];
            let plan = Plan::new(count);
            let agents: Vec<Entity> = (0..count)
                .map(|i| {
                    with_kind!(kind_of(i, kinds), |shape, material| {
                        spawn!(world, [states[plan.state_of[i]]], shape, material)
                    })
                })
                .collect();
            for index in plan.selecting() {
                world.entity_from_id(agents[index]).add(IsSelected::id());
            }
            for index in plan.targeting() {
                let target = agents[plan.target_of(index)];
                world
                    .entity_from_id(agents[index])
                    .add((Targeting::id(), target));
            }
            let unselected = |state: Entity| {
                world
                    .query()
                    .with(state)
                    .without(IsSelected::id())
                    .set_cached()
                    .build()
            };
            Self {
                alert: unselected(states[1]),
                fleeing: unselected(states[2]),
                targeting: world
                    .query()
                    .with(IsAlert::id())
                    .or()
                    .with(IsFleeing::id())
                    .with((Targeting::id(), flecs::Wildcard::id()))
                    .set_cached()
                    .build(),
                plan,
                agents,
                states,
                counted: 0.,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                agents,
                states,
                alert,
                fleeing,
                targeting,
                counted,
            } = self;
            let f = plan.advance();
            plan.change_states(f, |index, current| {
                let next = if current == 2 { 0 } else { current + 1 };
                world
                    .entity_from_id(agents[index])
                    .remove(states[current])
                    .add(states[next]);
            });
            plan.reselect(f, |leaving, entering| {
                world
                    .entity_from_id(agents[leaving])
                    .remove(IsSelected::id());
                world.entity_from_id(agents[entering]).add(IsSelected::id());
            });
            plan.retarget(f, |leaving, entering| {
                let target = agents[plan.target_of(leaving)];
                world
                    .entity_from_id(agents[leaving])
                    .remove((Targeting::id(), target));
                let target = agents[plan.target_of(entering)];
                world
                    .entity_from_id(agents[entering])
                    .add((Targeting::id(), target));
            });

            *counted = 0.;
            alert.each(|_| *counted += 1.);
            fleeing.each(|_| *counted += 1.);
            targeting.each(|_| *counted += 1.);
        }

        fn checksum(&mut self) -> Vec<f64> {
            let Self {
                world,
                agents,
                states,
                counted,
                ..
            } = self;
            let selected = world.count(IsSelected::id());
            let targeting = targeting_count(world);
            let mut sum = 0.;
            for (i, &agent) in agents.iter().enumerate() {
                sum += ((i + 1) * (state_of(world, states, agent) + 1)) as f64;
            }
            vec![*counted, selected as f64, targeting as f64, sum]
        }

        fn check(&mut self) {
            let Self {
                world,
                plan,
                agents,
                states,
                counted,
                ..
            } = self;
            assert_eq!(world.count(IsSelected::id()) as usize, plan.count / 64);
            assert_eq!(targeting_count(world) as usize, plan.count / 32);
            for (i, &agent) in agents.iter().enumerate() {
                assert_eq!(state_of(world, states, agent), plan.state_of[i]);
                assert_eq!(
                    world.entity_from_id(agent).has(IsSelected::id()),
                    plan.selected[i]
                );
            }
            for index in plan.targeting() {
                let holder = world.entity_from_id(agents[index]);
                let target = holder.target(Targeting::id(), 0).unwrap().id();
                assert_eq!(target, agents[plan.target_of(index)]);
            }
            assert_eq!(*counted, plan.expected());
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
