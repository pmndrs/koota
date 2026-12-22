#include "../common.h"

namespace {

struct Place {
    double x, y, scale;
};
struct Velocity {
    double x, y;
};
struct Bounds {
    double x, y;
};
struct Local {
    double x, y;
};
struct Global {
    double x, y;
};

struct Head {
    double size;
};
struct Body {
    double width;
};
struct Arm {
    double reach;
};
struct Leg {
    double length;
};
struct Cloth {
    double shine;
};
struct Leather {
    double shine;
};
struct Metal {
    double shine;
};

struct PartOf {};
struct Part {
    flecs::entity_t actor;
};

void place_part(const Local& local, Global& part, const Place& place) {
    part.x = place.x + local.x * place.scale;
    part.y = place.y + local.y * place.scale;
}

void grow(Bounds& bounds, const Global& part) {
    if (part.x > bounds.x) bounds.x = part.x;
    if (part.y > bounds.y) bounds.y = part.y;
}

struct ActorParts {
    flecs::world world;
    Membership membership;
    std::vector<flecs::entity> actors;
    std::vector<flecs::entity> parts;

    flecs::query<Place, Velocity> moving;
    /** The place is matched on the actor, so a table shares one with all its parts. */
    flecs::query<const Local, Global, const Place> follow;
    /** Every part holds the relation, so the callback asks each one for its target. */
    flecs::query<const Local, Global> follow_by_target;
    flecs::query<const Local, Global, const Part> follow_by_field;
    /** Parts grouped by actor. */
    flecs::query<const Global> parts_of;
    flecs::query<const Place, Bounds> reset;
    flecs::query<const Global, const Part> fit_by_field;

    ActorParts(size_t count, size_t kinds, Membership membership) : membership(membership) {
        auto part_of = world.component<PartOf>().add(flecs::Exclusive);
        if (membership == Relation) part_of.add(flecs::Traversable);
        if (membership == DontFragment) part_of.add(flecs::DontFragment);
        for (size_t i = 0; i < count / 8; i++) {
            actors.push_back(world.entity()
                                 .set<Place>({i + 0.5, 0.25, 1.5})
                                 .set<Velocity>({0.5, 0.5})
                                 .set<Bounds>({0.5, 0.5}));
        }
        for (size_t i = 0; i < actors.size() * 7; i++) {
            auto part = world.entity()
                            .set<Local>({(i % 5) + 0.5, (i % 3) + 0.25})
                            .set<Global>({0.5, 0.5});
            size_t kind = kind_of(i, kinds);
            switch (kind % 4) {
                case 0: part.set<Head>({1}); break;
                case 1: part.set<Body>({2}); break;
                case 2: part.set<Arm>({3}); break;
                default: part.set<Leg>({4});
            }
            switch (kind / 4) {
                case 0: part.set<Cloth>({1}); break;
                case 1: part.set<Leather>({2}); break;
                default: part.set<Metal>({3});
            }
            auto actor = actors[i % actors.size()];
            if (membership == Field) part.set<Part>({actor});
            else part.add<PartOf>(actor);
            parts.push_back(part);
        }
        moving = world.query_builder<Place, Velocity>().cached().build();
        if (membership == Relation) {
            follow = world.query_builder<const Local, Global, const Place>()
                         .term_at(2)
                         .up<PartOf>()
                         .cached()
                         .build();
            parts_of = world.query_builder<const Global>().group_by<PartOf>().cached().build();
        } else if (membership == DontFragment) {
            follow_by_target = world.query_builder<const Local, Global>().cached().build();
        } else {
            follow_by_field =
                world.query_builder<const Local, Global, const Part>().cached().build();
            reset = world.query_builder<const Place, Bounds>().cached().build();
            fit_by_field = world.query_builder<const Global, const Part>().cached().build();
        }
    }

    void move_actors() {
        moving.each([](Place& place, Velocity& velocity) {
            velocity.x -= place.x * 0.0625;
            velocity.y -= place.y * 0.0625;
            place.x += velocity.x;
            place.y += velocity.y;
        });
    }

    void follow_actors() {
        if (membership == Relation) {
            follow.each(place_part);
        } else if (membership == DontFragment) {
            follow_by_target.each([](flecs::entity part, const Local& local, Global& global) {
                place_part(local, global, part.target<PartOf>().get<Place>());
            });
        } else {
            follow_by_field.each([this](const Local& local, Global& global, const Part& part) {
                place_part(local, global, world.entity(part.actor).get<Place>());
            });
        }
    }

    void fit() {
        if (membership == Field) {
            reset.each([](const Place& place, Bounds& bounds) { bounds = {place.x, place.y}; });
            fit_by_field.each([this](const Global& global, const Part& part) {
                grow(world.entity(part.actor).get_mut<Bounds>(), global);
            });
            return;
        }
        for (auto actor : actors) {
            const Place& place = actor.get<Place>();
            Bounds bounds = {place.x, place.y};
            if (membership == Relation) {
                parts_of.iter().set_group(actor).each(
                    [&](const Global& global) { grow(bounds, global); });
            } else {
                world.each(world.pair<PartOf>(actor),
                           [&](flecs::entity part) { grow(bounds, part.get<Global>()); });
            }
            actor.get_mut<Bounds>() = bounds;
        }
    }
};

}  // namespace

extern "C" {

void* actor_parts_create(size_t count, size_t kinds, int membership) {
    return new ActorParts(count, kinds, static_cast<Membership>(membership));
}

void actor_parts_destroy(ActorParts* s) { delete s; }

void actor_parts_run(ActorParts* s, size_t part) {
    if (part == 0 || part == 1) s->move_actors();
    if (part == 0 || part == 2) s->follow_actors();
    if (part == 0 || part == 3) s->fit();
}

double actor_parts_checksum(ActorParts* s) {
    double sum = 0;
    for (auto actor : s->actors) {
        const Bounds& bounds = actor.get<Bounds>();
        sum += bounds.x + bounds.y * 2;
    }
    for (auto part : s->parts) {
        const Global& global = part.get<Global>();
        sum += global.x * 3 + global.y * 4;
    }
    return sum;
}

size_t actor_parts_tables(ActorParts* s) { return count_tables(s->world, s->parts); }
}
