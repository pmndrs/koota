import { useActions, useMachine, useWorld } from '@koota/react';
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
  OptionsIcon,
  QueryIcon,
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
] as const;

interface HeaderProps {
  counts: Record<Tab, number>;
  isOpen: boolean;
  onOpenOptions: () => void;
}

/**
 * The tabs used most, with a menu at the end for the others. One picked from the menu joins the row
 * while it is on screen, and the tab on screen is all that is left of the panel once minimized.
 */
export function Header({ counts, isOpen, onOpenOptions }: HeaderProps) {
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
        <span>{formatCount(counts[active.tab])}</span>
      </Button>
    );
  }

  const isInRow = (item: (typeof TABS)[number], i: number) =>
    // An app does not have to use systems, and then their tab has nothing to show.
    i < 3 || item === active || (item.tab === 'systems' && counts.systems > 0);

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
          <span>{formatCount(counts[tab])}</span>
        </Button>
      ))}
      <Menu title="More">
        {TABS.filter((item, i) => !isInRow(item, i)).map(({ tab, title, Icon }) => (
          <Row key={tab} onClick={() => pickTab(tab)}>
            <RowIcon>
              <Icon />
            </RowIcon>
            <RowName>{title}</RowName>
            <RowCount>{counts[tab]}</RowCount>
          </Row>
        ))}
        <RowDivider />
        <Row onClick={onOpenOptions}>
          <RowIcon>
            <OptionsIcon />
          </RowIcon>
          <RowName>Options</RowName>
        </Row>
      </Menu>
    </div>
  );
}
