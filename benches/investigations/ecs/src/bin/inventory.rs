#![allow(dead_code)]
//! scenarios/inventory. Variants: `one kind`, `12 kinds`, with the owner held by a relation.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| Some(if count == 512 { 3110240.5 } else { 1312182727. }),
    decimals: None,
};

/// The side of the frame that no engine owns: which item changes hands and who gets it.
struct Plan {
    count: usize,
    owners: usize,
    owner_of: Vec<usize>,
    trades: usize,
    turnovers: usize,
    oldest: usize,
    openings: usize,
}

impl Plan {
    fn new(count: usize) -> Self {
        let owners = count / 16;
        Self {
            count,
            owners,
            owner_of: (0..count)
                .map(|i| (harness::imul(i + 1, 0x9e3779b1) >> 8) as usize % owners)
                .collect(),
            trades: 0,
            turnovers: 0,
            oldest: 0,
            openings: 0,
        }
    }

    /// The items traded this frame, each with its next owner.
    fn trade(&mut self, mut hand: impl FnMut(usize, usize)) {
        let mask = self.count - 1;
        let base = (self.trades * (self.count / 32)) & mask;
        self.trades = (self.trades + 1) & mask;
        for i in 0..self.count / 32 {
            let index = ((base + i) * 2731) & mask;
            self.owner_of[index] = (self.owner_of[index] + 5) % self.owners;
            hand(index, self.owner_of[index]);
        }
    }

    /// The items used up this frame, each with the owner of the one picked up in its place.
    fn turnover(&mut self, mut replace: impl FnMut(usize, usize)) {
        let mask = self.count - 1;
        let base = (self.turnovers * (self.count / 64)) & mask;
        self.turnovers = (self.turnovers + 1) & mask;
        for i in 0..self.count / 64 {
            let index = ((base + i) * 1365) & mask;
            self.owner_of[index] = (self.owner_of[index] + 3) % self.owners;
            replace(index, self.owner_of[index]);
        }
    }

    /// The chests replaced this frame.
    fn replace_chests(&mut self, mut replace: impl FnMut(usize)) {
        for _ in 0..self.count / 512 {
            replace(self.oldest);
            self.oldest = (self.oldest + 1) % (self.count / 64);
        }
    }

    /// The owners whose items are added up this frame.
    fn open(&mut self, mut open: impl FnMut(usize)) {
        let base = self.openings * (self.count / 64);
        self.openings = (self.openings + 1) & (self.count - 1);
        for i in 0..self.count / 64 {
            open((base + i) % self.owners);
        }
    }
}

mod bevy {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, with_kind};
    use bevy_ecs::prelude::*;

    #[derive(Component)]
    struct Price(f64);
    #[derive(Component)]
    struct Stack(f64);
    #[derive(Component)]
    struct Weight(f64);
    #[derive(Component)]
    struct Durability(f64);
    #[derive(Component)]
    struct Owner(f64);

    #[derive(Component)]
    #[relationship(relationship_target = Items)]
    struct OwnedBy(Entity);
    /// Items are despawned with their owner.
    #[derive(Component)]
    #[relationship_target(relationship = OwnedBy, linked_spawn)]
    struct Items(Vec<Entity>);

    pub struct Sim {
        world: World,
        kinds: usize,
        plan: Plan,
        owners: Vec<Entity>,
        items: Vec<Entity>,
        chests: Vec<Entity>,
        held: QueryState<&'static Items>,
        priced: QueryState<(&'static Price, &'static Stack)>,
        total: f64,
    }

    fn spawn_item(world: &mut World, kinds: usize, slot: usize, owner: Entity) -> Entity {
        let price = Price((slot % 64) as f64 + 0.5);
        let stack = Stack((slot % 8) as f64 + 1.);
        let owner = OwnedBy(owner);
        with_kind!(kind_of(slot, kinds), |shape, material| {
            world
                .spawn((
                    price,
                    stack,
                    Weight(1.5),
                    Durability(100.5),
                    shape,
                    material,
                    owner,
                ))
                .id()
        })
    }

    fn spawn_chest(world: &mut World, kinds: usize) -> Entity {
        let chest = world.spawn(Owner(-1.)).id();
        for slot in 0..16 {
            spawn_item(world, kinds, slot, chest);
        }
        chest
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let mut world = World::new();
            let plan = Plan::new(count);
            let owners: Vec<Entity> = (0..plan.owners)
                .map(|index| world.spawn(Owner(index as f64)).id())
                .collect();
            let items = (0..count)
                .map(|i| spawn_item(&mut world, kinds, i, owners[plan.owner_of[i]]))
                .collect();
            let chests = (0..count / 64)
                .map(|_| spawn_chest(&mut world, kinds))
                .collect();
            Self {
                held: world.query(),
                priced: world.query(),
                world,
                kinds,
                plan,
                owners,
                items,
                chests,
                total: 0.5,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                kinds,
                plan,
                owners,
                items,
                chests,
                held,
                priced,
                total,
            } = self;
            plan.trade(|index, owner| {
                world
                    .entity_mut(items[index])
                    .insert(OwnedBy(owners[owner]));
            });
            plan.turnover(|index, owner| {
                world.despawn(items[index]);
                items[index] = spawn_item(world, *kinds, index, owners[owner]);
            });
            plan.replace_chests(|oldest| {
                world.despawn(chests[oldest]);
                chests[oldest] = spawn_chest(world, *kinds);
            });
            let (held, priced) = (held.query(world), priced.query(world));
            plan.open(|owner| {
                // An owner without items holds no list.
                let Ok(held) = held.get(owners[owner]) else {
                    return;
                };
                for item in priced.iter_many(held.iter()) {
                    let (price, stack) = item.unwrap();
                    *total += price.0 * stack.0;
                }
            });
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let alive = self.world.query::<&Price>().iter(&self.world).count();
            let mut sum = self.total + alive as f64;
            for &item in &self.items {
                let item = self.world.entity(item);
                let owner = item.get::<OwnedBy>().unwrap().0;
                let value = item.get::<Price>().unwrap().0 * item.get::<Stack>().unwrap().0;
                sum += value * (self.world.get::<Owner>(owner).unwrap().0 + 1.);
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &item) in self.items.iter().enumerate() {
                let owner = self.world.get::<OwnedBy>(item).unwrap().0;
                assert_eq!(owner, self.owners[self.plan.owner_of[i]]);
            }
            let alive = self.world.query::<&Price>().iter(&self.world).count();
            assert_eq!(alive, self.items.len() + self.chests.len() * 16);
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, spawn, with_kind};
    use flecs_ecs::prelude::*;

    #[derive(Component)]
    struct Price(f64);
    #[derive(Component)]
    struct Stack(f64);
    #[derive(Component)]
    struct Weight(f64);
    #[derive(Component)]
    struct Durability(f64);
    #[derive(Component)]
    struct Owner(f64);
    #[derive(Component)]
    struct OwnedBy;

    pub struct Sim {
        kinds: usize,
        plan: Plan,
        owners: Vec<Entity>,
        items: Vec<Entity>,
        chests: Vec<Entity>,
        total: f64,
        /// The items in one group per owner, so an owner's items are walked without a search.
        owned: Query<(&'static Price, &'static Stack)>,
        world: World,
    }

    fn spawn_item(world: &World, kinds: usize, slot: usize, owner: Entity) -> Entity {
        with_kind!(kind_of(slot, kinds), |shape, material| {
            spawn!(
                world,
                [(OwnedBy, owner)],
                Price((slot % 64) as f64 + 0.5),
                Stack((slot % 8) as f64 + 1.),
                Weight(1.5),
                Durability(100.5),
                shape,
                material
            )
        })
    }

    fn spawn_chest(world: &World, kinds: usize) -> Entity {
        let chest = world.entity().set(Owner(-1.)).id();
        for slot in 0..16 {
            spawn_item(world, kinds, slot, chest);
        }
        chest
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let world = World::new();
            // An item has one owner and is deleted with it.
            world
                .component::<OwnedBy>()
                .add_trait::<flecs::Exclusive>()
                .add_trait::<(flecs::OnDeleteTarget, flecs::Delete)>();
            let plan = Plan::new(count);
            let owners: Vec<Entity> = (0..plan.owners)
                .map(|index| world.entity().set(Owner(index as f64)).id())
                .collect();
            let items = (0..count)
                .map(|i| spawn_item(&world, kinds, i, owners[plan.owner_of[i]]))
                .collect();
            let chests = (0..count / 64)
                .map(|_| spawn_chest(&world, kinds))
                .collect();
            Self {
                kinds,
                plan,
                owners,
                items,
                chests,
                total: 0.5,
                owned: world.query().group_by(OwnedBy).set_cached().build(),
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                kinds,
                plan,
                owners,
                items,
                chests,
                total,
                owned,
            } = self;
            plan.trade(|index, owner| {
                world
                    .entity_from_id(items[index])
                    .add((OwnedBy, owners[owner]));
            });
            plan.turnover(|index, owner| {
                world.entity_from_id(items[index]).destruct();
                items[index] = spawn_item(world, *kinds, index, owners[owner]);
            });
            plan.replace_chests(|oldest| {
                world.entity_from_id(chests[oldest]).destruct();
                chests[oldest] = spawn_chest(world, *kinds);
            });
            plan.open(|owner| {
                owned.set_group(owners[owner]).each(|(price, stack)| {
                    *total += price.0 * stack.0;
                });
            });
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = self.total + self.world.new_query::<&Price>().count() as f64;
            for &item in &self.items {
                let item = self.world.entity_from_id(item);
                let index = item
                    .target(OwnedBy, 0)
                    .unwrap()
                    .get::<&Owner>(|owner| owner.0);
                sum +=
                    item.get::<(&Price, &Stack)>(|(price, stack)| price.0 * stack.0) * (index + 1.);
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &item) in self.items.iter().enumerate() {
                let owner = self.world.entity_from_id(item).target(OwnedBy, 0).unwrap();
                assert_eq!(owner.id(), self.owners[self.plan.owner_of[i]]);
            }
            let alive = self.world.new_query::<&Price>().count() as usize;
            assert_eq!(alive, self.items.len() + self.chests.len() * 16);
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
