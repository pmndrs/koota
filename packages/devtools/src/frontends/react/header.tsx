import { useActions, useMachine, useTrait, useWorld } from '@koota/react';
import { Fragment } from 'react';
import { readArchetypeCount } from '../../archetypes/archetypes';
import { readEntityCount } from '../../entities/membership';
import { navigationActions } from '../../navigation/actions';
import { getTab, isAtHome } from '../../navigation/screen';
import { Screen, type Tab } from '../../navigation/traits';
import { panelActions } from '../../panel/actions';
import { Size } from '../../panel/traits';
import { readQueries } from '../../queries/queries';
import { countSystems, readQueriesInUse } from '../../systems/system-info';
import { getTraitType, readTraits } from '../../traits/trait-info';
import { AppWorlds } from '../../worlds/traits';
import { useRecording } from './systems/use-recording';
import { Button } from './ui/button';
import { formatCount } from './ui/format-count';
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
import { Row, RowCount, RowDivider, RowIcon, RowName } from './ui/row';
import { formatAltKey } from './ui/use-hotkeys';
import { useLive } from './use-app-data';
import { useAppWorld } from './use-app-world';
import { usePanel } from './use-panel';
import styles from './header.module.css';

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
function useTabCount(tab: Tab): number | undefined {
  const world = useWorld();
  const panel = usePanel();
  const app = useAppWorld();
  const recording = useRecording();
  return useLive(() => {
    switch (tab) {
      case 'worlds':
        return world.get(panel, AppWorlds)!.length;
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

function TabCount({ tab }: { tab: Tab }) {
  const count = useTabCount(tab);
  return count === undefined ? null : <span>{formatCount(count)}</span>;
}

/**
 * The tabs there is room for, with a menu at the end for the others. One picked from the menu joins
 * the row while it is on screen, and the tab on screen is all that is left of the panel once
 * minimized.
 */
export function Header({ isOpen }: { isOpen: boolean }) {
  const world = useWorld();
  const { pickTab } = useActions(navigationActions);
  const { toggle } = useActions(panelActions);
  // The tab follows from the screen.
  const panel = usePanel();
  useMachine(panel, Screen);
  const { width } = useTrait(panel, Size)!;
  // As many as fit with counts of three digits, next to one more from the menu and its button.
  const room = width < 380 ? Math.floor((width - 84) / 44) : TABS.length;
  const active = TABS.find(({ tab }) => tab === getTab(world))!;
  // An app that is known to run no systems has nothing to show in their tab.
  const hasSystems = useTabCount('systems') !== 0;

  if (!isOpen) {
    return (
      <Button title={`Show ${active.title} (${formatAltKey('M')})`} onClick={toggle}>
        <active.Icon />
        <TabCount tab={active.tab} />
      </Button>
    );
  }

  const isInRow = (item: (typeof TABS)[number], i: number) =>
    item === active || (i < room && (item.tab !== 'systems' || hasSystems));
  const others = TABS.filter((item, i) => !isInRow(item, i));

  return (
    <div className={styles.tabs}>
      {TABS.filter(isInRow).map(({ tab, title, Icon }) => (
        <Button
          key={tab}
          active={tab === active.tab}
          tooltip={title}
          hotkey={isAtHome(world, tab) ? formatAltKey('M') : undefined}
          onClick={() => pickTab(tab)}
        >
          <Icon />
          <TabCount tab={tab} />
        </Button>
      ))}
      {others.length > 0 && (
        <Menu title="More">
          {others.map(({ tab, title, Icon }) => (
            <Fragment key={tab}>
              {tab === 'settings' && others.length > 1 && <RowDivider />}
              <Row onClick={() => pickTab(tab)}>
                <RowIcon>
                  <Icon />
                </RowIcon>
                <RowName>{title}</RowName>
                {tab !== 'settings' && (
                  <RowCount>
                    <TabCount tab={tab} />
                  </RowCount>
                )}
              </Row>
            </Fragment>
          ))}
        </Menu>
      )}
    </div>
  );
}
