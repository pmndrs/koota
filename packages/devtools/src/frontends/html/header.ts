import { readArchetypeCount } from '../../archetypes/archetypes';
import { readEntityCount } from '../../entities/membership';
import { navigationActions } from '../../navigation/actions';
import { getTab, isAtHome } from '../../navigation/screen';
import type { Tab } from '../../navigation/traits';
import { panelActions } from '../../panel/actions';
import { getPanel } from '../../panel/panel';
import { IsOpen, Size } from '../../panel/traits';
import { readQueries } from '../../queries/queries';
import { getRecording } from '../../systems/recorded';
import { countSystems, readQueriesInUse } from '../../systems/system-info';
import { getTraitType, readTraits } from '../../traits/trait-info';
import { AppWorlds } from '../../worlds/traits';
import { getAppWorld } from './app-world';
import styles from './header.module.css';
import { getDevtools } from './panel';
import { Button } from './ui/button';
import { h } from './ui/element';
import { formatCount } from './ui/format-count';
import { formatAltKey } from './ui/hotkeys';
import {
  ArchetypeIcon,
  EntityIcon,
  GraphIcon,
  QueryIcon,
  SettingsIcon,
  SystemIcon,
  TraitIcon,
  WorldIcon,
} from './ui/icons';
import { Menu } from './ui/menu';
import { once, oncePerReading } from './ui/refresh';
import { Row, RowCount, RowDivider, RowIcon, RowName } from './ui/row';
import { type Child, each, when } from './ui/view';

/** The ones used most come first. Those that have no room wait behind the more button. */
const TABS = [
  { tab: 'worlds', title: 'World', Icon: WorldIcon },
  { tab: 'entities', title: 'Entities', Icon: EntityIcon },
  { tab: 'traits', title: 'Traits', Icon: TraitIcon },
  { tab: 'systems', title: 'Systems', Icon: SystemIcon },
  { tab: 'archetypes', title: 'Archetypes', Icon: ArchetypeIcon },
  { tab: 'queries', title: 'Queries', Icon: QueryIcon },
  { tab: 'relations', title: 'Relations', Icon: GraphIcon },
  { tab: 'settings', title: 'Settings', Icon: SettingsIcon },
] as const;

/**
 * How many there are of what the tab is about. There is no count for the settings, nor for the
 * systems as long as nobody knows.
 */
function followTabCount(tab: Tab): () => number | undefined {
  const world = getDevtools();
  const app = getAppWorld();
  return oncePerReading(() => {
    const recording = getRecording(world);
    switch (tab) {
      case 'worlds':
        return world.get(getPanel(world), AppWorlds)!.length;
      case 'entities':
        return readEntityCount(app);
      case 'traits':
        return readTraits(app).length;
      case 'systems':
        return countSystems(recording);
      case 'archetypes':
        return readArchetypeCount(app);
      case 'queries':
        return (recording ? readQueriesInUse(recording) : readQueries(app)).length;
      case 'relations':
        return readTraits(app).filter((trait) => getTraitType(trait) === 'rel').length;
      default:
        return undefined;
    }
  });
}

function TabCount(tab: Tab): Child {
  const count = followTabCount(tab);
  return when(
    () => count() !== undefined,
    () => h('span', {}, () => formatCount(count()!))
  );
}

/**
 * The tabs there is room for, with a menu at the end for the others. One picked from the menu joins
 * the row while it is on screen, and the tab on screen is all that is left of the panel once
 * minimized.
 */
export function Header(): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  const getActive = once(() => TABS.find(({ tab }) => tab === getTab(world))!);

  return when(
    () => world.has(panel, IsOpen),
    () => Tabs(getActive),
    () =>
      when(getActive, ({ tab, title, Icon }) =>
        Button(
          {
            title: `Show ${title} (${formatAltKey('M')})`,
            onclick: () => panelActions(world).toggle(),
          },
          Icon(),
          TabCount(tab)
        )
      )
  );
}

function Tabs(getActive: () => (typeof TABS)[number]): HTMLElement {
  const world = getDevtools();
  const panel = getPanel(world);
  const { pickTab } = navigationActions(world);
  const countSystems = followTabCount('systems');

  const getShown = once(() => {
    const { width } = world.get(panel, Size)!;
    // As many as fit with counts of three digits, next to one more from the menu and its button.
    const room = width < 380 ? Math.floor((width - 84) / 44) : TABS.length;
    // An app that is known to run no systems has nothing to show in their tab.
    const fits = ({ tab }: (typeof TABS)[number], i: number) =>
      i < room && (tab !== 'systems' || countSystems() !== 0);
    return TABS.filter((item, i) => item === getActive() || fits(item, i));
  });
  const getOthers = once(() => TABS.filter((item) => !getShown().includes(item)));

  return h(
    'div',
    { class: styles.tabs },
    each(
      getShown,
      ({ tab }) => tab,
      ({ tab, title, Icon }) =>
        Button(
          {
            active: () => tab === getActive().tab,
            tooltip: title,
            hotkey: () => (isAtHome(world, tab) ? formatAltKey('M') : undefined),
            onclick: () => pickTab(tab),
          },
          Icon(),
          TabCount(tab)
        )
    ),
    when(
      () => getOthers().length > 0,
      () =>
        Menu('More', () =>
          each(
            getOthers,
            ({ tab }) => tab,
            ({ tab, title, Icon }) => [
              tab === 'settings' && when(() => getOthers().length > 1, RowDivider),
              Row(
                { onclick: () => pickTab(tab) },
                RowIcon(Icon()),
                RowName(title),
                tab !== 'settings' && RowCount(TabCount(tab))
              ),
            ]
          )
        )
    )
  );
}
