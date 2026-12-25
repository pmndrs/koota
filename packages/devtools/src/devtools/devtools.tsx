import type { World } from '@koota/core';
import { useMemo, useState } from 'react';
import type { Editor } from '../types';
import { getWorldEntity } from './model/entity-info';
import { nameRevision } from './model/revision';
import { getTraitType } from './model/trait-info';
import { isInspecting, type NavEvent, type NavState } from './state/nav';
import { HighlightProvider, useHighlight } from './state/use-highlight';
import { SendProvider, useNav } from './state/use-nav';
import { useWorldCounts, useWorldTraits, useWorldVersion } from './state/use-world-data';
import { useWorlds } from './state/use-worlds';
import { WorldProvider } from './state/use-world';
import { Panel } from './ui/panel';
import { ScrollArea } from './ui/scroll-area';
import { useHotkeys } from './ui/use-hotkeys';
import { ArchetypeDetail } from './views/archetypes/archetype-detail';
import { WorldArchetypeList } from './views/archetypes/world-archetype-list';
import { EntityDetail } from './views/entities/entity-detail';
import { WorldEntityList } from './views/entities/entity-list';
import { RelationGraph } from './views/graph/relation-graph';
import { Header } from './views/header';
import { QueryDetail } from './views/queries/query-detail';
import { WorldQueryList } from './views/queries/query-list';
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

/** Tells pages of one kind apart, so each starts at its top. */
function getScreenKey(nav: NavState): string {
  switch (nav.screen) {
    case 'world-detail':
      return `world:${nav.world.id}`;
    case 'entity-detail':
      return `entity:${nav.entity}`;
    case 'archetype-detail':
      return `archetype:${nav.archetype.id}`;
    case 'trait-detail':
      return `trait:${nav.trait.id}`;
    case 'query-detail':
      return `query:${nav.query.hash}`;
    default:
      return nav.screen;
  }
}

interface InspectorProps extends Omit<DevtoolsProps, 'world'> {
  /** Never empty. */
  worlds: World[];
}

/**
 * The root of the panel. It owns the navigation machine and what every
 * screen needs to know of the world, and lets every row send events to it.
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
  const counts = useWorldCounts(world);
  // Any screen can show the name of an entity.
  useWorldVersion(world, nameRevision);
  const { nav, send } = useNav(world, worlds, traits);
  const highlight = useHighlight(
    world,
    nav.screen === 'entity-detail' ? nav.entity : null,
    isInspecting(nav),
    send
  );
  const [isOpen, setIsOpen] = useState(defaultOpen);

  const toggleInspect = () => {
    setIsOpen(true);
    send({ type: 'toggle-inspect' });
  };
  const toggleOpen = () => {
    if (isInspecting(nav)) send({ type: 'toggle-inspect' });
    setIsOpen(!isOpen);
  };
  useHotkeys({
    'Alt+KeyI': toggleInspect,
    'Alt+KeyM': toggleOpen,
    ...(isInspecting(nav) && { Escape: toggleInspect }),
  });

  const relationTraits = useMemo(
    () => traits.filter((trait) => getTraitType(trait) === 'rel'),
    [traits]
  );

  const sendEvent = (event: NavEvent) => {
    if (event.type === 'open-world') setPicked(event.world);
    send(event);
  };

  const renderScreen = () => {
    switch (nav.screen) {
      case 'world-list':
        // With a single world the list is no choice.
        if (worlds.length === 1) return <WorldDetail world={world} />;
        return <WorldList worlds={worlds} activeWorld={world} />;
      case 'world-detail':
        return <WorldDetail world={nav.world} />;
      case 'entity-list':
        return <WorldEntityList isInspecting={isInspecting(nav)} />;
      case 'entity-detail':
        // The world entity is the world, and both tabs land on the same page for it.
        if (nav.entity === getWorldEntity(world)) return <WorldDetail world={world} />;
        return <EntityDetail entity={nav.entity} />;
      case 'archetype-list':
        return <WorldArchetypeList />;
      case 'archetype-detail':
        return <ArchetypeDetail archetype={nav.archetype} />;
      case 'trait-list':
        return <TraitList traits={traits} />;
      case 'trait-detail':
        return <TraitDetail trait={nav.trait} editor={editor} />;
      case 'query-list':
        return <WorldQueryList />;
      case 'query-detail':
        return <QueryDetail query={nav.query} />;
    }
  };

  return (
    <WorldProvider value={world}>
      <HighlightProvider value={highlight}>
        <SendProvider value={sendEvent}>
          <Panel
            defaultPosition={defaultPosition}
            isOpen={isOpen}
            header={
              <Header
                nav={nav}
                counts={{
                  ...counts,
                  worlds: worlds.length,
                  traits: traits.length,
                  graph: relationTraits.length,
                }}
                isOpen={isOpen}
                onToggle={toggleOpen}
              />
            }
          >
            {nav.screen === 'graph' ? (
              <RelationGraph key={world.id} relationTraits={relationTraits} />
            ) : (
              <ScrollArea key={getScreenKey(nav)}>{renderScreen()}</ScrollArea>
            )}
          </Panel>
        </SendProvider>
      </HighlightProvider>
    </WorldProvider>
  );
}
