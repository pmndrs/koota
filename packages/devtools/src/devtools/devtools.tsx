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
import { Panel } from './ui/panel/panel';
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

  const screenKey =
    nav.screen === 'world-detail'
      ? `world:${nav.world.id}`
      : nav.screen === 'entity-detail'
        ? `entity:${nav.entity}`
        : nav.screen === 'trait-detail'
          ? `trait:${nav.trait.id}`
          : nav.screen;

  return (
    <WorldProvider value={world}>
      <HighlightProvider value={highlight}>
        <Panel defaultPosition={defaultPosition} defaultOpen={defaultOpen}>
          <Panel.Header>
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
          </Panel.Header>

          <Panel.Content scrollKey={screenKey} locked={nav.screen === 'graph'}>
            {nav.screen === 'world-list' &&
              (worlds.length > 1 ? (
                <WorldList worlds={worlds} activeWorld={world} onSelect={openWorld} />
              ) : (
                <WorldDetail world={world} onSelectTrait={openTrait} onSelectEntity={openEntity} />
              ))}
            {nav.screen === 'world-detail' && (
              <WorldDetail world={nav.world} onSelectTrait={openTrait} onSelectEntity={openEntity} />
            )}
            {nav.screen === 'entity-list' && <WorldEntityList onSelect={openEntity} />}
            {nav.screen === 'entity-detail' &&
              // The world entity is the world; both tabs land on the same page for it.
              (nav.entity === getWorldEntity(world) ? (
                <WorldDetail world={world} onSelectTrait={openTrait} onSelectEntity={openEntity} />
              ) : (
                <EntityDetail
                  key={nav.entity}
                  entity={nav.entity}
                  onSelectTrait={openTrait}
                  onSelectEntity={openEntity}
                />
              ))}
            {nav.screen === 'trait-list' && <TraitList traits={traits} onSelect={openTrait} />}
            {nav.screen === 'trait-detail' && (
              <TraitDetail
                key={nav.trait.id}
                trait={nav.trait}
                editor={editor}
                onSelectEntity={openEntity}
              />
            )}
            {nav.screen === 'graph' && (
              <RelationGraph relationTraits={relationTraits} onSelectEntity={openEntity} />
            )}
          </Panel.Content>
        </Panel>
      </HighlightProvider>
    </WorldProvider>
  );
}
