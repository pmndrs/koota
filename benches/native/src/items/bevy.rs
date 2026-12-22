use super::{Items, Plan, Values, values};
use crate::Membership;
use bevy_ecs::prelude::*;
use bevy_ecs::system::SystemState;

#[derive(Component)]
struct Price(f64);
#[derive(Component)]
struct Stack(f64);
#[derive(Component)]
struct Weight(#[allow(dead_code)] f64);
#[derive(Component)]
struct Durability(f64);

#[derive(Component)]
struct Weapon(#[allow(dead_code)] f64);
#[derive(Component)]
struct Food(#[allow(dead_code)] f64);
#[derive(Component)]
struct Potion(#[allow(dead_code)] f64);
#[derive(Component)]
struct Tool(#[allow(dead_code)] f64);
#[derive(Component)]
struct Common(#[allow(dead_code)] f64);
#[derive(Component)]
struct Rare(#[allow(dead_code)] f64);
#[derive(Component)]
struct Epic(#[allow(dead_code)] f64);

#[derive(Component)]
struct Owner {
    index: f64,
    discount: f64,
}

/// Items are despawned with their owner.
#[derive(Component)]
#[relationship(relationship_target = Owns)]
struct OwnedBy(Entity);
#[derive(Component)]
#[relationship_target(relationship = OwnedBy, linked_spawn)]
struct Owns(Vec<Entity>);

#[derive(Component)]
struct Owned(Entity);

type Open = SystemState<(
    Query<'static, 'static, &'static Owns>,
    Query<'static, 'static, (&'static Price, &'static Stack)>,
)>;

struct BevyItems {
    world: World,
    by_relation: bool,
    kinds: usize,
    owners: Vec<Entity>,
    items: Vec<Entity>,
    chests: Vec<Entity>,
    open: Open,
    open_by_field: QueryState<(&'static Price, &'static Stack, &'static Owned)>,
    list_by_field: QueryState<(Entity, &'static Owned)>,
}

/// Spawns with every component at once, so the item goes straight to its archetype.
fn spawn_with(world: &mut World, values: Values, link: impl Bundle) -> Entity {
    let base = (
        Price(values.price),
        Stack(values.stack),
        Weight(1.5),
        Durability(100.5),
        link,
    );
    match values.kind {
        0 => world.spawn((base, Weapon(4.0), Common(1.0))),
        1 => world.spawn((base, Food(90.0), Common(1.0))),
        2 => world.spawn((base, Potion(2.0), Common(1.0))),
        3 => world.spawn((base, Tool(3.0), Common(1.0))),
        4 => world.spawn((base, Weapon(4.0), Rare(2.0))),
        5 => world.spawn((base, Food(90.0), Rare(2.0))),
        6 => world.spawn((base, Potion(2.0), Rare(2.0))),
        7 => world.spawn((base, Tool(3.0), Rare(2.0))),
        8 => world.spawn((base, Weapon(4.0), Epic(3.0))),
        9 => world.spawn((base, Food(90.0), Epic(3.0))),
        10 => world.spawn((base, Potion(2.0), Epic(3.0))),
        _ => world.spawn((base, Tool(3.0), Epic(3.0))),
    }
    .id()
}

pub fn create(plan: Plan) -> Box<dyn Items> {
    let mut world = World::new();
    let owners: Vec<Entity> = (0..plan.owner_of.len() / 16)
        .map(|i| {
            let discount = 1.0 - (i % 4) as f64 * 0.125;
            world
                .spawn(Owner {
                    index: i as f64,
                    discount,
                })
                .id()
        })
        .collect();
    let mut items = BevyItems {
        open: SystemState::new(&mut world),
        open_by_field: world.query(),
        list_by_field: world.query(),
        world,
        by_relation: plan.membership != Membership::Field,
        kinds: plan.kinds,
        owners,
        items: Vec::new(),
        chests: Vec::new(),
    };
    for (i, &owner) in plan.owner_of.iter().enumerate() {
        let item = items.spawn_item(i, items.owners[owner]);
        items.items.push(item);
    }
    for _ in 0..plan.chests {
        let chest = items.spawn_chest();
        items.chests.push(chest);
    }
    Box::new(items)
}

impl BevyItems {
    fn spawn_item(&mut self, slot: usize, owner: Entity) -> Entity {
        let values = values(slot, self.kinds);
        if self.by_relation {
            spawn_with(&mut self.world, values, OwnedBy(owner))
        } else {
            spawn_with(&mut self.world, values, Owned(owner))
        }
    }

    fn spawn_chest(&mut self) -> Entity {
        let chest = self
            .world
            .spawn(Owner {
                index: -1.0,
                discount: 1.0,
            })
            .id();
        for i in 0..16 {
            self.spawn_item(i, chest);
        }
        chest
    }

    fn owner_of(&self, item: Entity) -> &Owner {
        let owner = if self.by_relation {
            self.world.get::<OwnedBy>(item).unwrap().0
        } else {
            self.world.get::<Owned>(item).unwrap().0
        };
        self.world.get::<Owner>(owner).unwrap()
    }
}

impl Items for BevyItems {
    fn give(&mut self, item: usize, owner: usize) {
        let (item, owner) = (self.items[item], self.owners[owner]);
        if self.by_relation {
            self.world.entity_mut(item).insert(OwnedBy(owner));
        } else {
            self.world.get_mut::<Owned>(item).unwrap().0 = owner;
        }
    }

    fn respawn(&mut self, item: usize, owner: usize) {
        self.world.despawn(self.items[item]);
        self.items[item] = self.spawn_item(item, self.owners[owner]);
    }

    fn replace_chest(&mut self, chest: usize) {
        let old = self.chests[chest];
        if !self.by_relation {
            let found: Vec<Entity> = (self.list_by_field.iter(&self.world))
                .filter(|(_, owned)| owned.0 == old)
                .map(|(item, _)| item)
                .collect();
            for item in found {
                self.world.despawn(item);
            }
        }
        self.world.despawn(old);
        self.chests[chest] = self.spawn_chest();
    }

    fn open(&mut self, owner: usize) -> f64 {
        let owner = self.owners[owner];
        let mut sum = 0.0;
        if self.by_relation {
            let (owners, items) = self.open.get(&self.world).unwrap();
            if let Ok(owns) = owners.get(owner) {
                for (price, stack) in items.iter_many(owns.iter()).flatten() {
                    sum += price.0 * stack.0;
                }
            }
        } else {
            for (price, stack, owned) in self.open_by_field.iter(&self.world) {
                if owned.0 == owner {
                    sum += price.0 * stack.0;
                }
            }
        }
        sum
    }

    fn repair(&mut self, item: usize, durability: f64) {
        self.world
            .get_mut::<Durability>(self.items[item])
            .unwrap()
            .0 = durability;
    }

    fn discounted(&mut self, item: usize) -> f64 {
        let item = self.items[item];
        self.world.get::<Price>(item).unwrap().0 * self.owner_of(item).discount
    }

    fn list(&mut self, owner: usize) -> f64 {
        let owner = self.owners[owner];
        let mut sum = 0.0;
        if self.by_relation {
            if let Some(owns) = self.world.get::<Owns>(owner) {
                for item in owns.iter() {
                    sum += self.world.get::<Price>(item).unwrap().0;
                }
            }
        } else {
            for (item, owned) in self.list_by_field.iter(&self.world) {
                if owned.0 == owner {
                    sum += self.world.get::<Price>(item).unwrap().0;
                }
            }
        }
        sum
    }

    fn item(&mut self, item: usize) -> (f64, f64, f64, f64) {
        let item = self.items[item];
        let owner = self.owner_of(item).index;
        let item = self.world.entity(item);
        let durability = item.get::<Durability>().unwrap().0;
        (
            item.get::<Price>().unwrap().0,
            item.get::<Stack>().unwrap().0,
            durability,
            owner,
        )
    }

    fn alive(&mut self) -> usize {
        self.world.query::<&Price>().iter(&self.world).count()
    }

    fn tables(&mut self) -> usize {
        let mut tables: Vec<_> = (self.items.iter())
            .map(|&item| self.world.entity(item).archetype().id())
            .collect();
        tables.sort();
        tables.dedup();
        tables.len()
    }
}
