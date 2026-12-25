import { getTab, isTabHome, type NavState, type Tab } from '../state/nav';
import { useSend } from '../state/use-nav';
import { Button } from '../ui/button';
import { formatCount } from '../ui/format-count';
import { ArchetypeIcon, EntityIcon, GraphIcon, QueryIcon, TraitIcon, WorldIcon } from '../ui/icons';
import { Menu } from '../ui/menu';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';
import { formatAltKey } from '../ui/use-hotkeys';
import styles from './header.module.css';

/** The ones after the third are used less and wait behind the more button. */
const TABS = [
  { tab: 'worlds', title: 'World', Icon: WorldIcon },
  { tab: 'entities', title: 'Entities', Icon: EntityIcon },
  { tab: 'traits', title: 'Traits', Icon: TraitIcon },
  { tab: 'archetypes', title: 'Archetypes', Icon: ArchetypeIcon },
  { tab: 'queries', title: 'Queries', Icon: QueryIcon },
  { tab: 'graph', title: 'Relations', Icon: GraphIcon },
] as const;

interface HeaderProps {
  nav: NavState;
  counts: Record<Tab, number>;
  isOpen: boolean;
  onToggle: () => void;
}

/**
 * The tabs used most, with a menu at the end for the others. One picked from the menu joins the row
 * while it is on screen, and the tab on screen is all that is left of the panel once minimized.
 */
export function Header({ nav, counts, isOpen, onToggle }: HeaderProps) {
  const send = useSend();
  const active = TABS.find(({ tab }) => tab === getTab(nav))!;

  if (!isOpen) {
    return (
      <Button title={`Show ${active.title} (${formatAltKey('M')})`} onClick={onToggle}>
        <active.Icon />
        <span>{formatCount(counts[active.tab])}</span>
      </Button>
    );
  }

  // Picking the tab that is already on screen has nowhere to go, so it puts the panel away.
  const pick = (tab: Tab) => {
    if (isTabHome(nav, tab)) onToggle();
    else send({ type: 'show-tab', tab });
  };

  const isInRow = (item: (typeof TABS)[number], i: number) => i < 3 || item === active;

  return (
    <div className={styles.tabs}>
      {TABS.filter(isInRow).map(({ tab, title, Icon }) => (
        <Button
          key={tab}
          active={tab === active.tab}
          tooltip={title}
          hotkey={isTabHome(nav, tab) ? formatAltKey('M') : undefined}
          onClick={() => pick(tab)}
        >
          <Icon />
          <span>{formatCount(counts[tab])}</span>
        </Button>
      ))}
      <Menu title="More">
        {TABS.filter((item, i) => !isInRow(item, i)).map(({ tab, title, Icon }) => (
          <Row key={tab} onClick={() => pick(tab)}>
            <RowIcon>
              <Icon />
            </RowIcon>
            <RowName>{title}</RowName>
            <RowCount>{counts[tab]}</RowCount>
          </Row>
        ))}
      </Menu>
    </div>
  );
}
