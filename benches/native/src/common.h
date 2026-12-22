#pragma once

#include <flecs.h>

#include <algorithm>
#include <cstdint>
#include <vector>

/** Matches Membership in main.rs. */
enum Membership { Relation, DontFragment, Field };

/** Matches hash in main.rs. */
inline size_t kind_of(size_t index, size_t kinds) {
    return ((static_cast<uint32_t>(index) + 1) * 0x85ebca6bu >> 8) % kinds;
}

inline size_t count_tables(flecs::world& world, const std::vector<flecs::entity>& entities) {
    std::vector<ecs_table_t*> tables;
    for (auto entity : entities) tables.push_back(ecs_get_table(world, entity));
    std::sort(tables.begin(), tables.end());
    return std::unique(tables.begin(), tables.end()) - tables.begin();
}
