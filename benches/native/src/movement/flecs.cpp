#include "../common.h"

namespace {

struct Position {
    double x, y;
};
struct Velocity {
    double x, y;
};
struct Transform {
    double x, y, scale;
};

struct Crate {
    double size;
};
struct Door {
    double width;
};
struct Lamp {
    double light;
};
struct Barrel {
    double volume;
};
struct Wood {
    double density;
};
struct Stone {
    double density;
};
struct Iron {
    double density;
};

struct Movement {
    flecs::world world;
    std::vector<flecs::entity> entities;
    flecs::query<const Position, Velocity> accelerate;
    flecs::query<Position, const Velocity> move;
    flecs::query<const Position, Transform> sync;

    Movement(size_t count, size_t kinds) {
        for (size_t i = 0; i < count; i++) {
            auto entity = world.entity()
                              .set<Position>({i + 0.5, 0.25})
                              .set<Velocity>({0.5, 0.5})
                              .set<Transform>({0.5, 0.5, 1.5});
            size_t kind = kind_of(i, kinds);
            switch (kind % 4) {
                case 0: entity.set<Crate>({1}); break;
                case 1: entity.set<Door>({2}); break;
                case 2: entity.set<Lamp>({3}); break;
                default: entity.set<Barrel>({4});
            }
            switch (kind / 4) {
                case 0: entity.set<Wood>({1}); break;
                case 1: entity.set<Stone>({2}); break;
                default: entity.set<Iron>({3});
            }
            entities.push_back(entity);
        }
        accelerate = world.query_builder<const Position, Velocity>().cached().build();
        move = world.query_builder<Position, const Velocity>().cached().build();
        sync = world.query_builder<const Position, Transform>().cached().build();
    }

    void run(size_t part) {
        switch (part) {
            case 0:
                for (size_t i = 1; i < 4; i++) run(i);
                break;
            case 1:
                accelerate.each([](const Position& position, Velocity& velocity) {
                    velocity.x -= position.x * 0.0625;
                    velocity.y -= position.y * 0.0625;
                });
                break;
            case 2:
                move.each([](Position& position, const Velocity& velocity) {
                    position.x += velocity.x;
                    position.y += velocity.y;
                });
                break;
            default:
                sync.each([](const Position& position, Transform& transform) {
                    transform.x = position.x * transform.scale;
                    transform.y = position.y * transform.scale;
                });
        }
    }
};

}  // namespace

extern "C" {

void* movement_create(size_t count, size_t kinds, int) { return new Movement(count, kinds); }

void movement_destroy(Movement* s) { delete s; }

void movement_run(Movement* s, size_t part) { s->run(part); }

double movement_checksum(Movement* s) {
    double sum = 0;
    for (auto entity : s->entities) {
        const Position& position = entity.get<Position>();
        const Transform& transform = entity.get<Transform>();
        sum += position.x + position.y * 2 + transform.x * 3 + transform.y * 4;
    }
    return sum;
}

size_t movement_tables(Movement* s) { return count_tables(s->world, s->entities); }
}
