import type { Entity, Trait, World } from '@koota/core';
import { useMemo, useState } from 'react';
import type { Editor } from '../types';
import { getWorldEntity } from './model/entity-info';
import { getTraitType } from './model/trait-info';
import { getTab } from './state/nav';
import { HighlightProvider, useHighlight } from './state/use-highlight';
import { useNav } from './state/use-nav';
import { useEntityCount, useWorldTraits } from './state/use-world-data';
import { useWorlds } from './state/use-worlds';
import { WorldProvider } from './state/use-world';
import { Panel } from './ui/panel';
import { ScrollArea } from './ui/scroll-area';
import { EntityDetail } from './views/entities/entity-detail';
import { WorldEntityList } from './views/entities/entity-list';
import { RelationGraph } from './views/graph/relation-graph';
import { Header } from './views/header';
import { TraitDetail } from './views/traits/trait-detail';
import { TraitList } from './views/traits/trait-list';
import { WorldDetail } from './views/worlds/world-detail';
import { WorldList } from './views/worlds/world-list';

export interface DevtoolsProps {
  /** The world to inspect, or a list to pick from. */
  world: World | readonly World[];
  defaultPosition?: { x: number; y: number };
  defaultOpen?: boolean;
  editor?: Editor;
}

/** The panel, once there is a world to inspect. */
export function Devtools({ world, ...options }: DevtoolsProps) {
  const worlds = useWorlds(world);
  if (worlds.length === 0) return null;
  return <Inspector {...options} worlds={worlds} />;
}

interface InspectorProps extends Omit<DevtoolsProps, 'world'> {
  /** Never empty. */
  worlds: World[];
}

/**
 * The root of the panel. It owns the navigation machine and what every
 * screen needs to know of the world, and hands each screen the events it can
 * send.
 */
function Inspector({
  worlds,
  defaultPosition = { x: 16, y: 16 },
  defaultOpen = true,
  editor = 'cursor',
}: InspectorProps) {
  // The world picked in the worlds tab, while it lasts.
  const [picked, setPicked] = useState<World | null>(null);
  const world = picked !== null && worlds.includes(picked) ? picked : worlds[0];

  const traits = useWorldTraits(world);
  const entityCount = useEntityCount(world);
  const { nav, send } = useNav(world, worlds, traits);
  const highlight = useHighlight(world, nav.screen === 'entity-detail' ? nav.entity : null);

  const relationTraits = useMemo(
    () => traits.filter((trait) => getTraitType(trait) === 'rel'),
    [traits]
  );

  const openEntity = (entity: Entity) => send({ type: 'open-entity', entity });
  const openTrait = (trait: Trait) => send({ type: 'open-trait', trait });
  const openWorld = (next: World) => {
    setPicked(next);
    send({ type: 'open-world', world: next });
  };

  // Tells pages of one kind apart, so each starts at its top.
  const screenKey =
    nav.screen === 'world-detail'
      ? `world:${nav.world.id}`
      : nav.screen === 'entity-detail'
        ? `entity:${nav.entity}`
        : nav.screen === 'trait-detail'
          ? `trait:${nav.trait.id}`
          : nav.screen;

  // The world entity is the world, and with a single world its list is no choice.
  const detailedWorld =
    nav.screen === 'world-detail'
      ? nav.world
      : (nav.screen === 'world-list' && worlds.length === 1) ||
          (nav.screen === 'entity-detail' && nav.entity === getWorldEntity(world))
        ? world
        : null;

  return (
    <WorldProvider value={world}>
      <HighlightProvider value={highlight}>
        <Panel
          defaultPosition={defaultPosition}
          defaultOpen={defaultOpen}
          header={
            <Header
              tab={getTab(nav)}
              counts={{
                worlds: worlds.length,
                entities: entityCount,
                traits: traits.length,
                graph: relationTraits.length,
              }}
              onShowTab={(tab) => send({ type: 'show-tab', tab })}
            />
          }
        >
          {nav.screen === 'graph' ? (
            <RelationGraph
              key={world.id}
              relationTraits={relationTraits}
              onSelectEntity={openEntity}
            />
          ) : (
            <ScrollArea key={screenKey}>
              {detailedWorld ? (
                <WorldDetail
                  world={detailedWorld}
                  onSelectTrait={openTrait}
                  onSelectEntity={openEntity}
                />
              ) : nav.screen === 'world-list' ? (
                <WorldList worlds={worlds} activeWorld={world} onSelect={openWorld} />
              ) : nav.screen === 'entity-list' ? (
                <WorldEntityList onSelect={openEntity} />
              ) : nav.screen === 'entity-detail' ? (
                <EntityDetail
                  entity={nav.entity}
                  onSelectTrait={openTrait}
                  onSelectEntity={openEntity}
                />
              ) : nav.screen === 'trait-list' ? (
                <TraitList traits={traits} onSelect={openTrait} />
              ) : nav.screen === 'trait-detail' ? (
                <TraitDetail trait={nav.trait} editor={editor} onSelectEntity={openEntity} />
              ) : null}
            </ScrollArea>
          )}
        </Panel>
      </HighlightProvider>
    </WorldProvider>
  );
}
