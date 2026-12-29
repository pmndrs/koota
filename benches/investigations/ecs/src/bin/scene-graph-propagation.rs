#![allow(dead_code)]
//! scenarios/scene-graph-propagation. Variants: `1%`, `10% dirty`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    // Creating the graph propagates once. No frame runs before the first one timed.
    setup: 0,
    pinned: |_, _| None,
    decimals: None,
};

/// One step of building the graph, in the order the scenario takes them. Nodes are named by
/// their place in the order of spawning.
enum Step {
    Group(f64),
    Leaf(f64),
    /// Makes the first node a child of the second.
    Adopt(usize, usize),
}

/// The graph while it is laid out, as `buildGraph` keeps it.
struct Layout {
    steps: Vec<Step>,
    parent: Vec<Option<usize>>,
    /// The nodes a frame can dirty, which leaves out a root made to join the last groups.
    listed: Vec<usize>,
    groups: Vec<usize>,
}

impl Layout {
    fn spawn(&mut self, step: Step) -> usize {
        self.steps.push(step);
        self.parent.push(None);
        self.parent.len() - 1
    }

    fn group(&mut self) -> usize {
        let group = self.spawn(Step::Group(((self.listed.len() * 37) % 65) as f64));
        self.listed.push(group);
        self.groups.push(group);
        group
    }

    fn leaf(&mut self) -> usize {
        let leaf = self.spawn(Step::Leaf(((self.listed.len() * 37) % 65) as f64));
        self.listed.push(leaf);
        leaf
    }

    fn adopt(&mut self, child: usize, parent: usize) {
        self.steps.push(Step::Adopt(child, parent));
        self.parent[child] = Some(parent);
    }

    /// Leaves at the bottom, then layers of groups that adopt what is below them until one
    /// root is left. A few more leaves are sprinkled into the groups on the way.
    fn new(count: usize) -> Self {
        let mut layout = Self {
            steps: Vec::new(),
            parent: Vec::new(),
            listed: Vec::new(),
            groups: Vec::new(),
        };
        let group_children = [2, 5, 8, 13, 24];
        let object_children = [0, 1, 0, 0, 3, 0, 0, 1];
        let mut group_cycle = 0;
        let mut object_cycle = 0;

        let bottom = count.min((count as f64 * 0.7).floor() as usize);
        let mut pending: Vec<usize> = (0..bottom).map(|_| layout.leaf()).collect();

        while pending.len() > 1 && layout.listed.len() < count {
            let mut next = Vec::new();
            let mut index = 0;
            while index < pending.len() && layout.listed.len() < count {
                let adopted =
                    group_children[group_cycle % group_children.len()].min(pending.len() - index);
                group_cycle += 1;
                let group = layout.group();
                for _ in 0..adopted {
                    layout.adopt(pending[index], group);
                    index += 1;
                }
                if layout.listed.len() < count {
                    let sprinkled = object_children[object_cycle % object_children.len()];
                    object_cycle += 1;
                    for _ in 0..sprinkled.min(count - layout.listed.len()) {
                        let leaf = layout.leaf();
                        layout.adopt(leaf, group);
                    }
                }
                next.push(group);
            }
            next.extend_from_slice(&pending[index..]);
            pending = next;
        }

        if pending.len() != 1 {
            let root = layout.spawn(Step::Group(0.));
            if pending.len() > 1 {
                layout.groups.push(root);
                for &child in &pending {
                    layout.adopt(child, root);
                }
            }
        }

        let mut i = 0;
        while layout.listed.len() < count {
            let leaf = layout.leaf();
            layout.adopt(leaf, layout.groups[i % layout.groups.len()]);
            i += 1;
        }
        layout
    }

    /// Fixed batches of nodes to dirty, balanced by what a node costs to propagate: its depth
    /// and the size of its subtree.
    fn batches(&self, dirty_fraction: f64) -> Vec<Vec<usize>> {
        let dirty = ((self.listed.len() as f64 * dirty_fraction).floor() as usize).max(1);
        let mut listed = vec![false; self.parent.len()];
        for &node in &self.listed {
            listed[node] = true;
        }
        // Each ancestor step adds an upward visit here and a descendant visit at the ancestor.
        let mut cost = vec![1usize; self.parent.len()];
        for &node in &self.listed {
            let mut parent = self.parent[node];
            while let Some(ancestor) = parent {
                cost[node] += 1;
                if listed[ancestor] {
                    cost[ancestor] += 1;
                }
                parent = self.parent[ancestor];
            }
        }

        let mut candidates = self.listed.clone();
        candidates.sort_by(|&a, &b| cost[b].cmp(&cost[a]).then(a.cmp(&b)));
        let mut batches = vec![Vec::new(); self.listed.len().div_ceil(dirty).max(1)];
        let mut costs = vec![0; batches.len()];

        // Assign expensive nodes first to the lightest batch that still has room.
        for &candidate in &candidates {
            let mut lightest = 0;
            for batch in 0..batches.len() {
                if batches[batch].len() < dirty
                    && (batches[lightest].len() >= dirty || costs[batch] < costs[lightest])
                {
                    lightest = batch;
                }
            }
            batches[lightest].push(candidate);
            costs[lightest] += cost[candidate];
        }

        // A node is reported once however often it is set, so fill short batches with distinct
        // cheap nodes.
        for batch in &mut batches {
            let mut i = candidates.len();
            while batch.len() < dirty {
                i -= 1;
                if !batch.contains(&candidates[i]) {
                    batch.push(candidates[i]);
                }
            }
        }
        batches
    }
}

/// The side of the scenario that no engine owns: the shape of the graph and the nodes each
/// frame dirties.
struct Plan {
    steps: Vec<Step>,
    batches: Vec<Vec<usize>>,
    frames: usize,
}

impl Plan {
    fn new(count: usize, variant: &str) -> Self {
        let layout = Layout::new(count);
        let batches = layout.batches(if variant == "10% dirty" { 0.1 } else { 0.01 });
        Self {
            steps: layout.steps,
            batches,
            frames: 0,
        }
    }

    /// The nodes dirtied this frame, each with its new value. The value follows the id Koota
    /// gives the node, which counts the spawns of a world from 1.
    fn dirty(&mut self, mut set: impl FnMut(usize, f64)) {
        for &node in &self.batches[self.frames % self.batches.len()] {
            set(node, ((self.frames + node + 1) % 65) as f64);
        }
        self.frames += 1;
    }
}

mod bevy {
    use crate::{Plan, Step};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;

    #[derive(Component)]
    struct IsGroup;
    #[derive(Component)]
    struct IsObject;
    #[derive(Component)]
    struct Value(f64);
    #[derive(Component)]
    struct TotalValue(f64);

    /// The queries the propagation system takes. The hierarchy is Bevy's own `ChildOf` and
    /// `Children`.
    type Propagation = SystemState<(
        Query<'static, 'static, Entity, Changed<Value>>,
        Query<'static, 'static, &'static ChildOf>,
        Query<'static, 'static, &'static Value>,
        Query<'static, 'static, &'static mut TotalValue>,
        Query<'static, 'static, &'static Children>,
    )>;

    pub struct Sim {
        world: World,
        plan: Plan,
        nodes: Vec<Entity>,
        dirtied: QueryState<&'static mut Value>,
        propagation: Propagation,
        totals: QueryState<(Entity, &'static TotalValue)>,
    }

    fn ancestor_sum(entity: Entity, parents: &Query<&ChildOf>, values: &Query<&Value>) -> f64 {
        let mut sum = 0.;
        let mut current = entity;
        while let Ok(child_of) = parents.get(current) {
            current = child_of.parent();
            sum += values.get(current).unwrap().0;
        }
        sum
    }

    fn descend(
        entity: Entity,
        ancestor_sum: f64,
        values: &Query<&Value>,
        totals: &mut Query<&mut TotalValue>,
        children: &Query<&Children>,
    ) {
        let total = ancestor_sum + values.get(entity).unwrap().0;
        if let Ok(mut held) = totals.get_mut(entity) {
            held.0 = total;
        }
        if let Ok(list) = children.get(entity) {
            for child in list.iter() {
                descend(child, total, values, totals, children);
            }
        }
    }

    impl Sim {
        /// For each node whose value changed, sums its ancestors and passes the total down.
        fn propagate(&mut self) {
            let (changed, parents, values, mut totals, children) =
                self.propagation.get_mut(&mut self.world).unwrap();
            for entity in &changed {
                descend(
                    entity,
                    ancestor_sum(entity, &parents, &values),
                    &values,
                    &mut totals,
                    &children,
                );
            }
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let plan = Plan::new(count, variant);
            let mut world = World::new();
            let mut nodes = Vec::new();
            for step in &plan.steps {
                match *step {
                    Step::Group(value) => nodes.push(world.spawn((IsGroup, Value(value))).id()),
                    Step::Leaf(value) => {
                        nodes.push(world.spawn((IsObject, Value(value), TotalValue(0.))).id());
                    }
                    Step::Adopt(child, parent) => {
                        world
                            .entity_mut(nodes[child])
                            .insert(ChildOf(nodes[parent]));
                    }
                }
            }
            let mut sim = Self {
                dirtied: world.query(),
                propagation: SystemState::new(&mut world),
                totals: world.query(),
                world,
                plan,
                nodes,
            };
            // Every node counts as changed at first. Start with the totals up to date.
            sim.propagate();
            sim.world.clear_trackers();
            sim
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                nodes,
                dirtied,
                ..
            } = self;
            let mut values = dirtied.query_mut(&mut *world);
            plan.dirty(|node, value| values.get_mut(nodes[node]).unwrap().0 = value);
            self.propagate();
            self.world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for (_, total) in self.totals.iter(&self.world) {
                sum += total.0;
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (entity, total) in self.totals.iter(&self.world) {
                let mut expected = self.world.get::<Value>(entity).unwrap().0;
                let mut current = entity;
                while let Some(child_of) = self.world.get::<ChildOf>(current) {
                    current = child_of.parent();
                    expected += self.world.get::<Value>(current).unwrap().0;
                }
                assert_eq!(total.0, expected);
            }
        }
    }
}

mod flecs {
    use crate::harness::spawn;
    use crate::{Plan, Step};
    use flecs_ecs::prelude::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    #[derive(Component)]
    struct IsGroup;
    #[derive(Component)]
    struct IsObject;
    #[derive(Component, Clone)]
    struct Value(f64);
    #[derive(Component)]
    struct TotalValue(f64);

    pub struct Sim {
        plan: Plan,
        nodes: Vec<Entity>,
        /// The nodes whose value was set since the last propagation.
        changed: Rc<RefCell<Vec<Entity>>>,
        totals: Query<&'static TotalValue>,
        world: World,
    }

    fn ancestor_sum(entity: EntityView) -> f64 {
        let mut sum = 0.;
        let mut current = entity.parent();
        while let Some(parent) = current {
            sum += parent.cloned::<&Value>().0;
            current = parent.parent();
        }
        sum
    }

    fn descend(entity: EntityView, ancestor_sum: f64) {
        let total = ancestor_sum + entity.cloned::<&Value>().0;
        entity.try_get::<&mut TotalValue>(|held| held.0 = total);
        entity.each_child(|child| descend(child, total));
    }

    impl Sim {
        /// For each node whose value changed, sums its ancestors and passes the total down.
        fn propagate(&mut self) {
            for entity in self.changed.borrow_mut().drain(..) {
                let entity = self.world.entity_from_id(entity);
                descend(entity, ancestor_sum(entity));
            }
        }
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let plan = Plan::new(count, variant);
            let world = World::new();
            // Flecs has no filter for the entities whose component changed, so an observer
            // records each node whose value is set. A frame sets a node once at most, so a node
            // is recorded once, as Koota reports it.
            let changed = Rc::new(RefCell::new(Vec::new()));
            let record = changed.clone();
            world
                .observer::<flecs::OnSet, &Value>()
                .each_entity(move |entity, _| record.borrow_mut().push(entity.id()));
            let mut nodes = Vec::new();
            for step in &plan.steps {
                match *step {
                    Step::Group(value) => nodes.push(spawn!(world, [IsGroup], Value(value))),
                    Step::Leaf(value) => {
                        nodes.push(spawn!(world, [IsObject], Value(value), TotalValue(0.)))
                    }
                    Step::Adopt(child, parent) => {
                        world.entity_from_id(nodes[child]).child_of(nodes[parent]);
                    }
                }
            }
            let mut sim = Self {
                totals: world.query().set_cached().build(),
                plan,
                nodes,
                changed,
                world,
            };
            // Every node was recorded when it was spawned. Start with the totals up to date.
            sim.propagate();
            sim
        }

        fn frame(&mut self) {
            let Self {
                world, plan, nodes, ..
            } = self;
            plan.dirty(|node, value| {
                world.entity_from_id(nodes[node]).set(Value(value));
            });
            self.propagate();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            self.totals.each(|total| sum += total.0);
            vec![sum]
        }

        fn check(&mut self) {
            self.totals.each_entity(|entity, total| {
                let mut expected = entity.get::<&Value>(|value| value.0);
                let mut current = entity.parent();
                while let Some(parent) = current {
                    expected += parent.get::<&Value>(|value| value.0);
                    current = parent.parent();
                }
                assert_eq!(total.0, expected);
            });
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
