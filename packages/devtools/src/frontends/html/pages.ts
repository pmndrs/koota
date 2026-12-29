import type { Entity, World } from '@koota/core';
import { getScreen, getStart, isInspecting } from '../../navigation/screen';
import {
  PicksEntity,
  ShowsArchetype,
  ShowsArchetypes,
  ShowsEntities,
  ShowsEntity,
  ShowsQueries,
  ShowsQuery,
  ShowsSettings,
  ShowsSystem,
  ShowsSystems,
  ShowsTrait,
  ShowsTraits,
  ShowsWorld,
  ShowsWorlds,
} from '../../navigation/traits';
import { getPanel } from '../../panel/panel';
import { IsWide } from '../../panel/traits';
import { getRecording } from '../../systems/recorded';
import { ArchetypeDetail } from './archetypes/archetype-detail';
import { WorldArchetypes } from './archetypes/world-archetypes';
import { EntityDetail } from './entities/entity-detail';
import { WorldEntityList } from './entities/entity-list';
import { isDrawing } from './layout';
import { QueryDetail } from './queries/query-detail';
import { WorldQueryList } from './queries/query-list';
import { WorldRelations } from './relations/world-relations';
import { Settings } from './settings/settings';
import { SystemDetail } from './systems/system-detail';
import { SystemList } from './systems/system-list';
import { TraitDetail } from './traits/trait-detail';
import { TraitList } from './traits/trait-list';
import type { Child } from './ui/view';
import { WorldDetail } from './worlds/world-detail';
import { WorldList } from './worlds/world-list';

interface Page {
  /** Tells it from the others, also from those of its kind that are about something else. */
  key: string;
  build: () => Child;
}

/** The page for the screen that is on an entity. */
export function getPage(world: World, on: Entity): Page {
  switch (getScreen(world, on)) {
    case ShowsWorlds:
      return { key: 'worlds', build: WorldList };
    case ShowsWorld: {
      const panel = getPanel(world);
      const hasTraitsBeside = () => world.has(panel, IsWide) && getStart(world) === panel;
      return { key: 'world', build: () => WorldDetail(hasTraitsBeside) };
    }
    case ShowsEntities:
    case PicksEntity:
      return { key: 'entities', build: () => WorldEntityList(() => isInspecting(world)) };
    case ShowsEntity: {
      const { entity } = world.get(on, ShowsEntity)!;
      return { key: `entity:${entity}`, build: () => EntityDetail(entity) };
    }
    case ShowsTraits:
      return { key: 'traits', build: TraitList };
    case ShowsTrait: {
      const { trait } = world.get(on, ShowsTrait)!;
      return { key: `trait:${trait.id}`, build: () => TraitDetail(trait) };
    }
    case ShowsSystems:
      return { key: 'systems', build: SystemList };
    case ShowsSystem: {
      const { system } = world.get(on, ShowsSystem)!;
      const id = getRecording(world)?.systems.get(system)?.id;
      return { key: `system:${id}`, build: () => SystemDetail(system) };
    }
    case ShowsArchetypes:
      return { key: 'archetypes', build: () => WorldArchetypes(() => isDrawing(world)) };
    case ShowsArchetype: {
      const { archetype } = world.get(on, ShowsArchetype)!;
      return { key: `archetype:${archetype.id}`, build: () => ArchetypeDetail(archetype) };
    }
    case ShowsQueries:
      return { key: 'queries', build: WorldQueryList };
    case ShowsQuery: {
      const { query } = world.get(on, ShowsQuery)!;
      return { key: `query:${query.hash}`, build: () => QueryDetail(query) };
    }
    case ShowsSettings:
      return { key: 'settings', build: Settings };
    default:
      return { key: 'relations', build: () => WorldRelations(() => isDrawing(world)) };
  }
}
