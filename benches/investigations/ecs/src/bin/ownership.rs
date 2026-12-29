#![allow(dead_code)]
//! scenarios/ownership. Variants: `one kind`, `12 kinds`, with the owner held by a relation.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| Some(if count == 512 { 820202.5 } else { 286641376.5 }),
    decimals: None,
};

/// Owners are mixed, so the items of one owner are not neighbors.
fn owner_at(i: usize, owners: usize) -> usize {
    (harness::imul(i + 1, 0x9e3779b1) >> 8) as usize % owners
}

/// The side of the frame that no engine owns: which items and owners it touches.
struct Plan {
    count: usize,
    owners: usize,
    edits: usize,
    lookups: usize,
    listings: usize,
}

impl Plan {
    fn new(count: usize) -> Self {
        Self {
            count,
            owners: count / 16,
            edits: 0,
            lookups: 0,
            listings: 0,
        }
    }

    /// The items whose durability is written this frame, each with its next value.
    fn edit(&mut self, mut write: impl FnMut(usize, f64)) {
        let mask = self.count - 1;
        let f = self.edits;
        self.edits = (f + 1) & mask;
        for i in 0..self.count / 256 {
            let index = ((((f * (self.count / 256)) & mask) + i) * 1365) & mask;
            write(index, (f % 64) as f64 + 0.5);
        }
    }

    /// The items whose owner is looked up this frame.
    fn look_up(&mut self, mut read: impl FnMut(usize)) {
        let mask = self.count - 1;
        let base = (self.lookups * (self.count / 4)) & mask;
        self.lookups = (self.lookups + 1) & mask;
        for i in 0..self.count / 4 {
            read(((base + i) * 2731) & mask);
        }
    }

    /// The owners whose items are listed this frame.
    fn list(&mut self, mut list: impl FnMut(usize)) {
        let base = self.listings * (self.count / 128);
        self.listings = (self.listings + 1) & (self.count - 1);
        for i in 0..self.count / 128 {
            list((base + i) % self.owners);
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
    struct Owner {
        index: f64,
        discount: f64,
    }

    #[derive(Component)]
    #[relationship(relationship_target = Items)]
    struct OwnedBy(Entity);
    #[derive(Component)]
    #[relationship_target(relationship = OwnedBy)]
    struct Items(Vec<Entity>);

    pub struct Sim {
        world: World,
        plan: Plan,
        owners: Vec<Entity>,
        items: Vec<Entity>,
        worn: QueryState<&'static mut Durability>,
        owned: QueryState<(&'static Price, &'static OwnedBy)>,
        discounts: QueryState<&'static Owner>,
        held: QueryState<&'static Items>,
        priced: QueryState<&'static Price>,
        // Every value is a multiple of a sixteenth, so the sum is exact in whatever order it is added.
        total: f64,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let mut world = World::new();
            let plan = Plan::new(count);
            let owners: Vec<Entity> = (0..plan.owners)
                .map(|index| {
                    let discount = 1. - (index % 4) as f64 * 0.125;
                    world
                        .spawn(Owner {
                            index: index as f64,
                            discount,
                        })
                        .id()
                })
                .collect();
            let items = (0..count)
                .map(|i| {
                    let price = Price((i % 64) as f64 + 0.5);
                    let stack = Stack((i % 8) as f64 + 1.);
                    let owner = OwnedBy(owners[crate::owner_at(i, plan.owners)]);
                    with_kind!(kind_of(i, kinds), |shape, material| {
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
                })
                .collect();
            Self {
                worn: world.query(),
                owned: world.query(),
                discounts: world.query(),
                held: world.query(),
                priced: world.query(),
                world,
                plan,
                owners,
                items,
                total: 0.5,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                owners,
                items,
                worn,
                owned,
                discounts,
                held,
                priced,
                total,
            } = self;
            let mut worn = worn.query_mut(&mut *world);
            plan.edit(|index, value| {
                worn.get_mut(items[index]).unwrap().0 = value;
            });

            let (owned, discounts) = (owned.query(world), discounts.query(world));
            let mut sum = 0.;
            plan.look_up(|index| {
                let (price, owner) = owned.get(items[index]).unwrap();
                sum += price.0 * discounts.get(owner.0).unwrap().discount;
            });
            *total += sum;

            let (held, priced) = (held.query(world), priced.query(world));
            plan.list(|owner| {
                // An owner without items holds no list.
                let Ok(held) = held.get(owners[owner]) else {
                    return;
                };
                for price in priced.iter_many(held.iter()) {
                    *total += price.unwrap().0;
                }
            });
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = self.total;
            for &item in &self.items {
                let item = self.world.entity(item);
                let owner = self
                    .world
                    .get::<Owner>(item.get::<OwnedBy>().unwrap().0)
                    .unwrap();
                sum += item.get::<Price>().unwrap().0 * (owner.index + 1.);
                sum += item.get::<Durability>().unwrap().0;
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &item) in self.items.iter().enumerate() {
                let owner = self.world.get::<OwnedBy>(item).unwrap().0;
                assert_eq!(owner, self.owners[crate::owner_at(i, self.plan.owners)]);
            }
        }
    }
}

mod flecs {
    use crate::Plan;
    use crate::harness::{kind_of, kinds_in, spawn, with_kind};
    use flecs_ecs::prelude::*;

    #[derive(Component, Clone)]
    struct Price(f64);
    #[derive(Component)]
    struct Stack(f64);
    #[derive(Component)]
    struct Weight(f64);
    #[derive(Component)]
    struct Durability(f64);
    #[derive(Component, Clone)]
    struct Owner {
        index: f64,
        discount: f64,
    }
    #[derive(Component)]
    struct OwnedBy;

    pub struct Sim {
        plan: Plan,
        owners: Vec<Entity>,
        items: Vec<Entity>,
        // Every value is a multiple of a sixteenth, so the sum is exact in whatever order it is added.
        total: f64,
        world: World,
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let kinds = kinds_in(variant);
            let world = World::new();
            // Every read here goes from an item to its owner or back and no walk asks for the
            // relation, so it stays out of the tables.
            world
                .component::<OwnedBy>()
                .add_trait::<flecs::Exclusive>()
                .add_trait::<flecs::DontFragment>();
            let plan = Plan::new(count);
            let owners: Vec<Entity> = (0..plan.owners)
                .map(|index| {
                    let discount = 1. - (index % 4) as f64 * 0.125;
                    world
                        .entity()
                        .set(Owner {
                            index: index as f64,
                            discount,
                        })
                        .id()
                })
                .collect();
            let items = (0..count)
                .map(|i| {
                    let item = with_kind!(kind_of(i, kinds), |shape, material| {
                        spawn!(
                            world,
                            Price((i % 64) as f64 + 0.5),
                            Stack((i % 8) as f64 + 1.),
                            Weight(1.5),
                            Durability(100.5),
                            shape,
                            material
                        )
                    });
                    world
                        .entity_from_id(item)
                        .add((OwnedBy, owners[crate::owner_at(i, plan.owners)]))
                        .id()
                })
                .collect();
            Self {
                plan,
                owners,
                items,
                total: 0.5,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                owners,
                items,
                total,
            } = self;
            plan.edit(|index, value| {
                world.entity_from_id(items[index]).set(Durability(value));
            });

            let mut sum = 0.;
            plan.look_up(|index| {
                let item = world.entity_from_id(items[index]);
                let discount = item.target(OwnedBy, 0).unwrap().cloned::<&Owner>().discount;
                sum += item.cloned::<&Price>().0 * discount;
            });
            *total += sum;

            plan.list(|owner| {
                // The scenario lists the items and reads the price of each through the item.
                let owner = world.entity_from_id(owners[owner]);
                owner.each_child_of(OwnedBy, |item| {
                    *total += item.cloned::<&Price>().0;
                });
            });
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = self.total;
            for &item in &self.items {
                let item = self.world.entity_from_id(item);
                let index = item
                    .target(OwnedBy, 0)
                    .unwrap()
                    .get::<&Owner>(|owner| owner.index);
                item.get::<(&Price, &Durability)>(|(price, durability)| {
                    sum += price.0 * (index + 1.);
                    sum += durability.0;
                });
            }
            vec![sum]
        }

        fn check(&mut self) {
            for (i, &item) in self.items.iter().enumerate() {
                let owner = self.world.entity_from_id(item).target(OwnedBy, 0).unwrap();
                assert_eq!(
                    owner.id(),
                    self.owners[crate::owner_at(i, self.plan.owners)]
                );
            }
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
