#include <flecs.h>

#include <algorithm>
#include <vector>

namespace {

struct Position {
    double x, y;
};
struct Velocity {
    double x, y;
};
struct Health {
    double value;
};

struct Rifle {
    double ammo;
};
struct Medic {
    double supplies;
};
struct Scout {
    double range;
};
struct Engineer {
    double parts;
};
struct Light {
    double rating;
};
struct Medium {
    double rating;
};
struct Heavy {
    double rating;
};

struct Rally {
    double x, y;
};
struct Supply {
    double value;
};

struct MemberOf {};
struct Squad {
    flecs::entity_t entity;
};

/** Matches Membership in main.rs. */
enum Membership { Relation, DontFragment, Field };

void steer_to(const Position& position, Velocity& velocity, const Rally& rally) {
    velocity.x = (rally.x - position.x) * 0.125;
    velocity.y = (rally.y - position.y) * 0.125;
}

struct Squads {
    flecs::world world;
    Membership membership;
    std::vector<flecs::entity> squads;
    std::vector<flecs::entity> units;

    flecs::query<Rally> rallies;
    flecs::query<Position, const Velocity> moving;
    /** The rally point is matched on the squad, so a table shares one with all its units. */
    flecs::query<const Position, Velocity, const Rally> steer;
    /** Every unit holds the relation, so the callback asks each one for its target. */
    flecs::query<const Position, Velocity> steer_by_target;
    flecs::query<const Position, Velocity, const Squad> steer_by_field;
    /** Members grouped by squad. */
    flecs::query<Health> members;
    flecs::query<Health, const Squad> resupply_by_field;

    Squads(size_t count, const size_t* squad_of, const size_t* kind_of, Membership membership)
        : membership(membership) {
        auto member_of = world.component<MemberOf>().add(flecs::Exclusive);
        if (membership == Relation) member_of.add(flecs::Traversable);
        if (membership == DontFragment) member_of.add(flecs::DontFragment);

        for (size_t i = 0; i < count / 16; i++) {
            squads.push_back(
                world.entity().set<Rally>({i + 0.5, i * 0.5 + 0.25}).set<Supply>({i + 0.5}));
        }
        for (size_t i = 0; i < count; i++) {
            auto unit = world.entity()
                            .set<Position>({i + 0.5, 0.25})
                            .set<Velocity>({0.5, 0.5})
                            .set<Health>({100.5});
            switch (kind_of[i] % 4) {
                case 0: unit.set<Rifle>({30}); break;
                case 1: unit.set<Medic>({5}); break;
                case 2: unit.set<Scout>({8}); break;
                default: unit.set<Engineer>({3});
            }
            switch (kind_of[i] / 4) {
                case 0: unit.set<Light>({1}); break;
                case 1: unit.set<Medium>({2}); break;
                default: unit.set<Heavy>({3});
            }
            units.push_back(unit);
            join(i, squad_of[i]);
        }

        rallies = world.query_builder<Rally>().cached().build();
        moving = world.query_builder<Position, const Velocity>().cached().build();
        if (membership == Relation) {
            steer = world.query_builder<const Position, Velocity, const Rally>()
                        .term_at(2)
                        .up<MemberOf>()
                        .cached()
                        .build();
            members = world.query_builder<Health>().group_by<MemberOf>().cached().build();
        } else if (membership == DontFragment) {
            steer_by_target =
                world.query_builder<const Position, Velocity>().cached().build();
        } else {
            steer_by_field =
                world.query_builder<const Position, Velocity, const Squad>().cached().build();
            resupply_by_field = world.query_builder<Health, const Squad>().cached().build();
        }
    }

    void join(size_t unit, size_t squad) {
        if (membership == Field) units[unit].set<Squad>({squads[squad]});
        else units[unit].add<MemberOf>(squads[squad]);
    }
};

}  // namespace

extern "C" {

Squads* squads_create(size_t count, const size_t* squad_of, const size_t* kind_of, int membership) {
    return new Squads(count, squad_of, kind_of, static_cast<Membership>(membership));
}

void squads_destroy(Squads* s) { delete s; }

void squads_join(Squads* s, size_t unit, size_t squad) { s->join(unit, squad); }

void squads_advance(Squads* s) {
    s->rallies.each([](Rally& rally) {
        rally.x += 1;
        rally.y += 0.5;
    });
}

void squads_steer(Squads* s) {
    if (s->membership == Relation) {
        s->steer.each(steer_to);
    } else if (s->membership == DontFragment) {
        s->steer_by_target.each(
            [](flecs::entity unit, const Position& position, Velocity& velocity) {
                steer_to(position, velocity, unit.target<MemberOf>().get<Rally>());
            });
    } else {
        s->steer_by_field.each([s](const Position& position, Velocity& velocity, const Squad& squad) {
            steer_to(position, velocity, s->world.entity(squad.entity).get<Rally>());
        });
    }
}

void squads_move(Squads* s) {
    s->moving.each([](Position& position, const Velocity& velocity) {
        position.x += velocity.x;
        position.y += velocity.y;
    });
}

void squads_resupply(Squads* s) {
    if (s->membership == Field) {
        s->resupply_by_field.each([s](Health& health, const Squad& squad) {
            health.value = health.value * 0.5 + s->world.entity(squad.entity).get<Supply>().value;
        });
        return;
    }
    for (auto squad : s->squads) {
        double supply = squad.get<Supply>().value;
        auto refill = [supply](Health& health) { health.value = health.value * 0.5 + supply; };
        if (s->membership == Relation) s->members.iter().set_group(squad).each(refill);
        else s->world.each(s->world.pair<MemberOf>(squad), [&](flecs::entity unit) {
            refill(unit.get_mut<Health>());
        });
    }
}

void squads_unit(Squads* s, size_t index, double* out) {
    const Position& position = s->units[index].get<Position>();
    out[0] = position.x;
    out[1] = position.y;
    out[2] = s->units[index].get<Health>().value;
}

size_t squads_tables(Squads* s) {
    std::vector<ecs_table_t*> tables;
    for (auto unit : s->units) tables.push_back(ecs_get_table(s->world, unit));
    std::sort(tables.begin(), tables.end());
    return std::unique(tables.begin(), tables.end()) - tables.begin();
}
}
