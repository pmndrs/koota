#include <flecs.h>

#include <algorithm>
#include <vector>

namespace {

struct Price {
    double value;
};
struct Stack {
    double count;
};
struct Weight {
    double value;
};
struct Durability {
    double value;
};

struct Weapon {
    double damage;
};
struct Food {
    double calories;
};
struct Potion {
    double potency;
};
struct Tool {
    double speed;
};
struct Common {
    double bonus;
};
struct Rare {
    double bonus;
};
struct Epic {
    double bonus;
};

struct Owner {
    double index, discount;
};

struct OwnedBy {};
struct Owned {
    flecs::entity_t owner;
};

/** Matches Membership in main.rs. */
enum Membership { Relation, DontFragment, Field };

/** Matches Values in items.rs. */
struct Values {
    double price, stack;
    size_t kind;
};

struct Items {
    flecs::world world;
    Membership membership;
    std::vector<flecs::entity> owners;
    std::vector<flecs::entity> items;
    std::vector<flecs::entity> chests;
    std::vector<flecs::entity> found;

    /** Items grouped by owner. */
    flecs::query<const Price, const Stack> open;
    flecs::query<const Price, const Stack, const Owned> open_by_field;
    flecs::query<const Owned> list_by_field;

    explicit Items(Membership membership) : membership(membership) {
        auto owned_by = world.component<OwnedBy>()
                            .add(flecs::Exclusive)
                            .add(flecs::OnDeleteTarget, flecs::Delete);
        if (membership == DontFragment) owned_by.add(flecs::DontFragment);
        if (membership == Relation) {
            open = world.query_builder<const Price, const Stack>()
                       .group_by<OwnedBy>()
                       .cached()
                       .build();
        } else if (membership == Field) {
            open_by_field =
                world.query_builder<const Price, const Stack, const Owned>().cached().build();
            list_by_field = world.query_builder<const Owned>().cached().build();
        }
    }

    /** Creates with every component at once, so the item goes straight to its table. */
    flecs::entity spawn(const Values& values, flecs::entity owner) {
        const flecs::id_t categories[] = {world.id<Weapon>(), world.id<Food>(), world.id<Potion>(),
                                          world.id<Tool>()};
        const flecs::id_t qualities[] = {world.id<Common>(), world.id<Rare>(), world.id<Epic>()};
        double price = values.price, stack = values.stack;
        double weight = 1.5, durability = 100.5, category = 4, quality = 1;
        Owned owned = {owner};
        void* data[] = {&price, &stack, &weight, &durability, &category, &quality, nullptr};
        ecs_bulk_desc_t desc = {};
        desc.count = 1;
        desc.ids[0] = world.id<Price>();
        desc.ids[1] = world.id<Stack>();
        desc.ids[2] = world.id<Weight>();
        desc.ids[3] = world.id<Durability>();
        desc.ids[4] = categories[values.kind % 4];
        desc.ids[5] = qualities[values.kind / 4];
        if (membership == Field) {
            desc.ids[6] = world.id<Owned>();
            data[6] = &owned;
        } else if (membership == Relation) {
            desc.ids[6] = world.pair<OwnedBy>(owner);
        }
        desc.data = data;
        flecs::entity item(world, ecs_bulk_init(world, &desc)[0]);
        // A relation outside the tables is no part of the table the item is created in.
        if (membership == DontFragment) item.add<OwnedBy>(owner);
        return item;
    }

    flecs::entity owner_of(flecs::entity item) {
        if (membership == Field) return world.entity(item.get<Owned>().owner);
        return item.target<OwnedBy>();
    }

    template <typename Func>
    void each_item(flecs::entity owner, Func&& func) {
        if (membership != Field) {
            world.each(world.pair<OwnedBy>(owner), func);
            return;
        }
        list_by_field.each([&](flecs::entity item, const Owned& owned) {
            if (owned.owner == owner) func(item);
        });
    }
};

}  // namespace

extern "C" {

Items* items_create(int membership) { return new Items(static_cast<Membership>(membership)); }

void items_destroy(Items* s) { delete s; }

void items_add_owner(Items* s, double index, double discount) {
    s->owners.push_back(s->world.entity().set<Owner>({index, discount}));
}

void items_add_item(Items* s, const Values* values, size_t owner) {
    s->items.push_back(s->spawn(*values, s->owners[owner]));
}

void items_give(Items* s, size_t item, size_t owner) {
    if (s->membership == Field) s->items[item].set<Owned>({s->owners[owner]});
    else s->items[item].add<OwnedBy>(s->owners[owner]);
}

void items_respawn(Items* s, size_t item, const Values* values, size_t owner) {
    s->items[item].destruct();
    s->items[item] = s->spawn(*values, s->owners[owner]);
}

/** Takes the values of the 16 items inside. A place past the last one adds a chest. */
void items_replace_chest(Items* s, size_t chest, const Values* values) {
    if (chest == s->chests.size()) {
        s->chests.emplace_back();
    } else {
        flecs::entity old = s->chests[chest];
        if (s->membership == Field) {
            s->found.clear();
            s->each_item(old, [s](flecs::entity item) { s->found.push_back(item); });
            for (auto item : s->found) item.destruct();
        }
        old.destruct();
    }
    s->chests[chest] = s->world.entity().set<Owner>({-1, 1});
    for (int i = 0; i < 16; i++) s->spawn(values[i], s->chests[chest]);
}

double items_open(Items* s, size_t index) {
    flecs::entity owner = s->owners[index];
    double sum = 0;
    if (s->membership == Relation) {
        s->open.iter().set_group(owner).each(
            [&](const Price& price, const Stack& stack) { sum += price.value * stack.count; });
    } else if (s->membership == DontFragment) {
        s->each_item(owner, [&](flecs::entity item) {
            sum += item.get<Price>().value * item.get<Stack>().count;
        });
    } else {
        s->open_by_field.each([&](const Price& price, const Stack& stack, const Owned& owned) {
            if (owned.owner == owner) sum += price.value * stack.count;
        });
    }
    return sum;
}

void items_repair(Items* s, size_t item, double durability) {
    s->items[item].set<Durability>({durability});
}

double items_discounted(Items* s, size_t item) {
    return s->items[item].get<Price>().value * s->owner_of(s->items[item]).get<Owner>().discount;
}

double items_list(Items* s, size_t owner) {
    double sum = 0;
    s->each_item(s->owners[owner], [&](flecs::entity item) { sum += item.get<Price>().value; });
    return sum;
}

void items_item(Items* s, size_t index, double* out) {
    flecs::entity item = s->items[index];
    out[0] = item.get<Price>().value;
    out[1] = item.get<Stack>().count;
    out[2] = item.get<Durability>().value;
    out[3] = s->owner_of(item).get<Owner>().index;
}

size_t items_alive(Items* s) { return s->world.count<Price>(); }

size_t items_tables(Items* s) {
    std::vector<ecs_table_t*> tables;
    for (auto item : s->items) tables.push_back(ecs_get_table(s->world, item));
    std::sort(tables.begin(), tables.end());
    return std::unique(tables.begin(), tables.end()) - tables.begin();
}
}
