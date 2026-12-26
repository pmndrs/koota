import { useActions, useMachine, useWorld } from '@koota/react';
import { Fragment } from 'react';
import { navigationActions } from '../../navigation/actions';
import { getTab, isAtHome } from '../../navigation/screen';
import { Screen, type Tab } from '../../navigation/traits';
import { panelActions } from '../../panel/actions';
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
import { usePanel } from './use-panel';
import styles from './header.module.css';

/** The ones after the systems are used less and wait behind the more button. */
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

interface HeaderProps {
  /** Undefined for the systems as long as nobody knows, such as while they are not recorded. */
  counts: Record<Exclude<Tab, 'settings' | 'systems'>, number> & { systems: number | undefined };
  isOpen: boolean;
}

/** How many there are of what the tab is about. The settings are about the devtools. */
function TabCount({ counts, tab }: Pick<HeaderProps, 'counts'> & { tab: Tab }) {
  const count = tab === 'settings' ? undefined : counts[tab];
  return count === undefined ? null : <span>{formatCount(count)}</span>;
}

/**
 * The tabs used most, with a menu at the end for the others. One picked from the menu joins the row
 * while it is on screen, and the tab on screen is all that is left of the panel once minimized.
 */
export function Header({ counts, isOpen }: HeaderProps) {
  const world = useWorld();
  const { pickTab } = useActions(navigationActions);
  const { toggle } = useActions(panelActions);
  // The tab follows from the screen.
  useMachine(usePanel(), Screen);
  const active = TABS.find(({ tab }) => tab === getTab(world))!;

  if (!isOpen) {
    return (
      <Button title={`Show ${active.title} (${formatAltKey('M')})`} onClick={toggle}>
        <active.Icon />
        <TabCount counts={counts} tab={active.tab} />
      </Button>
    );
  }

  const isInRow = (item: (typeof TABS)[number], i: number) =>
    // An app that is known to run no systems has nothing to show in their tab.
    i < 3 || item === active || (item.tab === 'systems' && counts.systems !== 0);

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
          <TabCount counts={counts} tab={tab} />
        </Button>
      ))}
      <Menu title="More">
        {TABS.filter((item, i) => !isInRow(item, i)).map(({ tab, title, Icon }) => (
          <Fragment key={tab}>
            {tab === 'settings' && <RowDivider />}
            <Row onClick={() => pickTab(tab)}>
              <RowIcon>
                <Icon />
              </RowIcon>
              <RowName>{title}</RowName>
              {tab !== 'settings' && <RowCount>{counts[tab]}</RowCount>}
            </Row>
          </Fragment>
        ))}
      </Menu>
    </div>
  );
}
