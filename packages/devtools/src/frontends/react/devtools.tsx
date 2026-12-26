import type { Entity, World } from '@koota/core';
import {
  useActions,
  useHas,
  useMachine,
  useTarget,
  useTrait,
  useWorld,
  WorldProvider,
} from '@koota/react';
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { nameRevision } from '../../changes/revision';
import { navigationActions } from '../../navigation/actions';
import {
  getScreen,
  getStart,
  getTab,
  isGraph,
  readTrail,
  staysBeside,
} from '../../navigation/screen';
import {
  PicksEntity,
  Screen,
  ScreenMemory,
  ShowsArchetype,
  ShowsArchetypes,
  ShowsEntity,
  ShowsEntities,
  ShowsQueries,
  ShowsQuery,
  ShowsRelations,
  ShowsSettings,
  ShowsSystem,
  ShowsSystems,
  ShowsTrait,
  ShowsTraits,
  ShowsWorld,
  ShowsWorlds,
  SplitsGraphs,
  type Tab,
  tabs,
} from '../../navigation/traits';
import { panelActions } from '../../panel/actions';
import { IsRoomy, IsOpen, IsWide, Scale, Size } from '../../panel/traits';
import { runSchedule } from '../../schedule';
import { type Editor, isEditor } from '../../source/editors';
import { countSystems, readQueriesInUse } from '../../systems/system-info';
import { getTraitType } from '../../traits/trait-info';
import { createWorld } from '../../world';
import { worldActions } from '../../worlds/actions';
import { AppWorld, AppWorlds, Inspects } from '../../worlds/traits';
import { ArchetypeDetail } from './archetypes/archetype-detail';
import { WorldArchetypes } from './archetypes/world-archetypes';
import { onTick } from './clock';
import { EntityDetail } from './entities/entity-detail';
import { WorldEntityList } from './entities/entity-list';
import { Header } from './header';
import { keptPanel, keptSettings } from './kept';
import { QueryDetail } from './queries/query-detail';
import { WorldQueryList } from './queries/query-list';
import { RelationGraph } from './relations/relation-graph';
import { Settings } from './settings/settings';
import { SystemDetail } from './systems/system-detail';
import { SystemList } from './systems/system-list';
import { useRecording } from './systems/use-recording';
import { TraitDetail } from './traits/trait-detail';
import { TraitList } from './traits/trait-list';
import { PagePrompt } from './ui/page';
import { PageStack } from './ui/page-stack';
import { Split } from './ui/pane';
import { Panel } from './ui/panel';
import { PopsOver } from './ui/picker';
import { useHotkeys } from './ui/use-hotkeys';
import { KeptState } from './ui/use-kept-state';
import { useWorldCounts, useWorldTraits, useWorldVersion } from './use-app-data';
import { AppWorldProvider } from './use-app-world';
import { InList } from './use-navigation';
import { usePanel } from './use-panel';
import { WorldDetail, WorldTraits } from './worlds/world-detail';
import { WorldList } from './worlds/world-list';

export interface DevtoolsProps {
  /** The world to inspect, or a list to pick from. */
  world: World | readonly World[];
  defaultPosition?: { x: number; y: number };
  defaultOpen?: boolean;
  /** The editor that source opens in until another is picked in the settings, in place of the open one. */
  editor?: Editor;
}

/** Shows the world of the devtools, and runs its schedule for as long as it is on the page. */
export function Devtools({ world: input, defaultOpen = true, editor, ...options }: DevtoolsProps) {
  const apps = Array.isArray(input) ? (input as readonly World[]) : [input as World];
  const [world] = useState(() => {
    const { isOpen = defaultOpen, tab } = keptPanel.read();
    const settings = keptSettings.read();
    return createWorld(apps, {
      ...settings,
      isOpen,
      // What another version has kept may be gone.
      tab: tab && tab in tabs ? tab : undefined,
      editor: isEditor(settings.editor) ? settings.editor : editor,
    });
  });

  // An app may pass a new array on every render. Only a change of the worlds in it does anything.
  useLayoutEffect(() => worldActions(world).list(apps));

  // A layout effect runs before the effects of the views, so on each tick a view reads the app
  // after the schedule has caught up with it.
  useLayoutEffect(() => {
    const { follow, unfollow } = worldActions(world);
    follow();
    const stop = onTick(() => runSchedule(world));
    return () => {
      stop();
      unfollow();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <Inspector {...options} />
    </WorldProvider>
  );
}

type InspectorProps = Pick<DevtoolsProps, 'defaultPosition'>;

/** The panel, once there is a world to inspect. */
function Inspector({ defaultPosition = { x: 16, y: 16 } }: InspectorProps) {
  const [position] = useState(() => keptPanel.read().position ?? defaultPosition);
  const inspected = useTarget(usePanel(), Inspects);
  const app = useTrait(inspected, AppWorld);
  if (!app) return null;
  return (
    <AppWorldProvider value={app}>
      <Inspected app={app} defaultPosition={position} />
    </AppWorldProvider>
  );
}

/** What stands beside a list until something is picked. A graph has all of the room until then. */
const PROMPTS: Partial<Record<Tab, string>> = {
  worlds: 'Pick a world',
  entities: 'Pick an entity',
  traits: 'Pick a trait',
  systems: 'Pick a system',
  archetypes: 'Pick an archetype',
  queries: 'Pick a query',
  relations: 'Pick an entity',
};

/** The window with what is in it, which is left alone while the window is resized. */
function Frame({
  children,
  ...props
}: { header: ReactNode; children: ReactNode } & Required<InspectorProps>) {
  const panel = usePanel();
  const { resize } = useActions(panelActions);

  return (
    <Panel
      {...props}
      onMoved={(position) => keptPanel.keep({ position })}
      isOpen={useHas(panel, IsOpen)}
      scale={useTrait(panel, Scale)!.value}
      size={useTrait(panel, Size)!}
      onResize={(size, isDone) => {
        resize(size);
        if (isDone) keptSettings.keep({ size });
      }}
    >
      {children}
    </Panel>
  );
}

function Inspected({ app, defaultPosition }: Required<InspectorProps> & { app: World }) {
  const panel = usePanel();
  const isOpen = useHas(panel, IsOpen);
  const isInspecting = useHas(panel, PicksEntity);
  const { toggleInspect } = useActions(navigationActions);
  const { toggle } = useActions(panelActions);
  useHotkeys({
    'Alt+KeyI': toggleInspect,
    'Alt+KeyM': toggle,
    ...(isInspecting && { Escape: toggleInspect }),
  });

  const traits = useWorldTraits(app);
  const relationTraits = useMemo(
    () => traits.filter((trait) => getTraitType(trait) === 'rel'),
    [traits]
  );
  const recording = useRecording();
  const { entities, archetypes, queries } = useWorldCounts(app);
  const counts = {
    entities,
    archetypes,
    queries: recording ? readQueriesInUse(recording).length : queries,
    worlds: useTrait(panel, AppWorlds)!.length,
    traits: traits.length,
    systems: countSystems(recording),
    relations: relationTraits.length,
  };
  // Any screen can show the name of an entity.
  useWorldVersion(app, nameRevision);

  const world = useWorld();
  useMachine(panel, Screen);
  const isWide = useHas(panel, IsWide);
  const isRoomy = useHas(panel, IsRoomy);
  useHas(panel, SplitsGraphs);
  const start = getStart(world);
  useTrait(start, ShowsArchetypes);
  useTrait(start, ShowsRelations);
  const tab = getTab(world);
  useEffect(() => keptPanel.keep({ isOpen, tab }), [isOpen, tab]);

  // A graph that has all of the room makes way for its rows once a page is open.
  const isDrawing = isGraph(world, start) && (start === panel || staysBeside(world, start));
  // With less room a list has it all as well, and only its names stay beside a page.
  const isList = !isDrawing && getScreen(world, start) !== ShowsWorld;
  const hasNamesBeside = isRoomy && isList && start !== panel;
  const isSplit = isDrawing ? staysBeside(world, start) : isWide || hasNamesBeside;

  /** The key tells the pages of one kind apart, so each starts at its top. */
  const renderScreen = (on: Entity): ReactElement => {
    switch (getScreen(world, on)) {
      case ShowsWorlds:
        return <WorldList key="worlds" />;
      case ShowsWorld:
        return <WorldDetail key={`world:${app.id}`} hasTraitsBeside={isWide && start === panel} />;
      case ShowsEntities:
      case PicksEntity:
        return <WorldEntityList key="entities" isInspecting={isInspecting} />;
      case ShowsEntity: {
        const { entity } = world.get(on, ShowsEntity)!;
        return <EntityDetail key={`entity:${entity}`} entity={entity} />;
      }
      case ShowsTraits:
        return <TraitList key="traits" traits={traits} />;
      case ShowsTrait: {
        const { trait } = world.get(on, ShowsTrait)!;
        return <TraitDetail key={`trait:${trait.id}`} trait={trait} />;
      }
      case ShowsSystems:
        return <SystemList key="systems" />;
      case ShowsSystem: {
        const { system } = world.get(on, ShowsSystem)!;
        return <SystemDetail key={`system:${recording?.systems.get(system)?.id}`} system={system} />;
      }
      case ShowsArchetypes:
        return <WorldArchetypes key="archetypes" isGraph={isDrawing} />;
      case ShowsArchetype: {
        const { archetype } = world.get(on, ShowsArchetype)!;
        return <ArchetypeDetail key={`archetype:${archetype.id}`} archetype={archetype} />;
      }
      case ShowsQueries:
        return <WorldQueryList key="queries" />;
      case ShowsQuery: {
        const { query } = world.get(on, ShowsQuery)!;
        return <QueryDetail key={`query:${query.hash}`} query={query} />;
      }
      case ShowsSettings:
        return <Settings key="settings" />;
      default:
        return (
          <RelationGraph
            key={`relations:${app.id}`}
            relationTraits={relationTraits}
            isGraph={isDrawing}
          />
        );
    }
  };

  const show = (on: Entity, view = renderScreen(on)) => (
    <KeptState.Provider value={world.get(on, ScreenMemory)!}>{view}</KeptState.Provider>
  );
  const trail = readTrail(world);

  /** Shows the page and slides from one to the next that it leads to. */
  const renderPages = (path: string) => {
    const page = renderScreen(panel);
    return (
      <PageStack page={page.key!} path={path} depth={trail.length}>
        {show(panel, page)}
      </PageStack>
    );
  };

  /** The page beside the list, or what stands in for it until something is picked. */
  const renderAside = () => {
    if (start !== panel) {
      // Another pick from the list does not follow from the last one.
      const first = trail[trail.indexOf(start) + 1] ?? panel;
      return renderPages(renderScreen(first).key!);
    }
    if (getScreen(world) === ShowsWorld) return show(panel, <WorldTraits />);
    return !isDrawing && PROMPTS[tab] && <PagePrompt>{PROMPTS[tab]}</PagePrompt>;
  };

  return (
    <Frame defaultPosition={defaultPosition} header={<Header counts={counts} isOpen={isOpen} />}>
      <PopsOver.Provider value={isRoomy}>
        {isSplit ? (
          <Split aside={renderAside()} isDrawing={isDrawing}>
            <InList.Provider value>{show(start)}</InList.Provider>
          </Split>
        ) : (
          <InList.Provider value={start === panel}>{renderPages(tab)}</InList.Provider>
        )}
      </PopsOver.Provider>
    </Frame>
  );
}
