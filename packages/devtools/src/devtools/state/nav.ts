import type { Entity, Trait, World } from '@koota/core';
import type { Archetype } from '../model/archetypes';
import type { Query } from '../model/queries';

export type Tab = 'worlds' | 'entities' | 'archetypes' | 'traits' | 'queries' | 'graph';

/** Each screen the devtools can show. Detail screens carry their subject. */
export type NavState =
  | { screen: 'world-list' }
  | { screen: 'world-detail'; world: World }
  /** While inspecting, the next entity picked in the app opens. */
  | { screen: 'entity-list'; isInspecting?: boolean }
  | { screen: 'entity-detail'; entity: Entity }
  | { screen: 'archetype-list' }
  | { screen: 'archetype-detail'; archetype: Archetype }
  | { screen: 'trait-list' }
  | { screen: 'trait-detail'; trait: Trait }
  | { screen: 'query-list' }
  | { screen: 'query-detail'; query: Query }
  | { screen: 'graph' };

export type NavEvent =
  /** A header tab was picked. */
  | { type: 'show-tab'; tab: Tab }
  /** Inspecting was turned on or off. */
  | { type: 'toggle-inspect' }
  /** Something was picked anywhere: a list row, a graph node, a sheet item. */
  | { type: 'open-world'; world: World }
  | { type: 'open-entity'; entity: Entity }
  | { type: 'open-archetype'; archetype: Archetype }
  | { type: 'open-trait'; trait: Trait }
  | { type: 'open-query'; query: Query }
  /** A world was destroyed. */
  | { type: 'world-destroyed'; world: World }
  /** The world destroyed an entity. */
  | { type: 'entity-destroyed'; entity: Entity }
  /** The app took the selected tag off an entity. */
  | { type: 'entity-deselected'; entity: Entity }
  /** The world dropped an archetype, as when one of its traits left the tables. */
  | { type: 'archetype-dropped'; archetype: Archetype }
  /** The world no longer has a trait registered, which happens on reset. */
  | { type: 'trait-unregistered'; trait: Trait }
  /** The world dropped a query, as when a target it names was destroyed. */
  | { type: 'query-dropped'; query: Query };

export const INITIAL_NAV: NavState = { screen: 'entity-list' };

const TAB_HOME: Record<Tab, NavState> = {
  worlds: { screen: 'world-list' },
  entities: { screen: 'entity-list' },
  archetypes: { screen: 'archetype-list' },
  traits: { screen: 'trait-list' },
  queries: { screen: 'query-list' },
  graph: { screen: 'graph' },
};

/**
 * The navigation machine. Every screen accepts every event and answers it the same way, so any
 * path a user can take is a walk over this table.
 *
 *   event              | next screen
 *   -------------------|----------------------------------
 *   show-tab           | tab's home
 *   toggle-inspect     | entity-list, inspecting unless it was
 *   open-world         | world-detail
 *   open-entity        | entity-detail
 *   open-archetype     | archetype-detail
 *   open-trait         | trait-detail
 *   open-query         | query-detail
 *   world-destroyed    | world-list *
 *   entity-destroyed   | entity-list *
 *   entity-deselected  | entity-list *
 *   archetype-dropped  | archetype-list *
 *   trait-unregistered | trait-list *
 *   query-dropped      | query-list *
 *
 *   * only when the event names the subject on screen, and the same screen otherwise
 *
 * Picking a tab always lands on that tab's home, so it doubles as the way
 * back out of a detail screen. Inspecting belongs to the entity list, so
 * going anywhere ends it. The world list stands in for the world
 * detail when there is only one world; the view decides that, not the machine.
 */
export function transition(state: NavState, event: NavEvent): NavState {
  switch (event.type) {
    case 'show-tab':
      return TAB_HOME[event.tab];
    case 'toggle-inspect':
      return isInspecting(state) ? TAB_HOME.entities : { screen: 'entity-list', isInspecting: true };
    case 'open-world':
      return { screen: 'world-detail', world: event.world };
    case 'open-entity':
      return { screen: 'entity-detail', entity: event.entity };
    case 'open-archetype':
      return { screen: 'archetype-detail', archetype: event.archetype };
    case 'open-trait':
      return { screen: 'trait-detail', trait: event.trait };
    case 'open-query':
      return { screen: 'query-detail', query: event.query };
    case 'world-destroyed':
      return state.screen === 'world-detail' && state.world === event.world ? TAB_HOME.worlds : state;
    case 'entity-destroyed':
    case 'entity-deselected':
      return state.screen === 'entity-detail' && state.entity === event.entity
        ? TAB_HOME.entities
        : state;
    case 'archetype-dropped':
      return state.screen === 'archetype-detail' && state.archetype === event.archetype
        ? TAB_HOME.archetypes
        : state;
    case 'trait-unregistered':
      return state.screen === 'trait-detail' && state.trait === event.trait ? TAB_HOME.traits : state;
    case 'query-dropped':
      return state.screen === 'query-detail' && state.query === event.query
        ? TAB_HOME.queries
        : state;
  }
}

export function isInspecting(state: NavState): boolean {
  return state.screen === 'entity-list' && state.isInspecting === true;
}

export function getTab(state: NavState): Tab {
  switch (state.screen) {
    case 'world-list':
    case 'world-detail':
      return 'worlds';
    case 'entity-list':
    case 'entity-detail':
      return 'entities';
    case 'archetype-list':
    case 'archetype-detail':
      return 'archetypes';
    case 'trait-list':
    case 'trait-detail':
      return 'traits';
    case 'query-list':
    case 'query-detail':
      return 'queries';
    case 'graph':
      return 'graph';
  }
}

/** Whether a tab was picked while its home is already on screen. */
export function isTabHome(state: NavState, tab: Tab): boolean {
  return state.screen === TAB_HOME[tab].screen;
}
