import { useLayoutEffect, useRef, useState } from 'react';
import { getTab, isTabHome, type NavState, type Tab } from '../state/nav';
import { useSend } from '../state/use-nav';
import { Button } from '../ui/button';
import { formatCount } from '../ui/format-count';
import { ArchetypeIcon, EntityIcon, GraphIcon, QueryIcon, TraitIcon, WorldIcon } from '../ui/icons';
import { Menu } from '../ui/menu';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';
import { formatAltKey } from '../ui/use-hotkeys';
import { useTooltips } from '../ui/use-tooltips';
import styles from './header.module.css';

const TABS = [
  { tab: 'worlds', title: 'World', Icon: WorldIcon },
  { tab: 'entities', title: 'Entities', Icon: EntityIcon },
  { tab: 'archetypes', title: 'Archetypes', Icon: ArchetypeIcon },
  { tab: 'traits', title: 'Traits', Icon: TraitIcon },
  { tab: 'queries', title: 'Queries', Icon: QueryIcon },
  { tab: 'graph', title: 'Relations', Icon: GraphIcon },
] as const;

/**
 * Which tabs fit in the row. When some do not, the more button gets its room first and the tab
 * on screen always stays.
 */
function fitTabs(widths: number[], room: number, active: number) {
  if (widths.reduce((sum, width) => sum + width, 0) <= room) return TABS.map(() => true);
  room -= 24 + widths[active];
  return widths.map((width, i) => i === active || (room -= width) >= 0);
}

interface HeaderProps {
  nav: NavState;
  counts: Record<Tab, number>;
  isOpen: boolean;
  onToggle: () => void;
}

/**
 * The tabs, with a menu at the end for the ones that do not fit. The tab on screen is all that
 * is left of the panel while it is minimized.
 */
export function Header({ nav, counts, isOpen, onToggle }: HeaderProps) {
  const send = useSend();
  const row = useRef<HTMLDivElement>(null);
  const tooltips = useTooltips();
  const [size, setSize] = useState({ room: 0, widths: TABS.map(() => 0) });

  const active = TABS.findIndex(({ tab }) => tab === getTab(nav));
  const labels = TABS.map(({ tab }) => formatCount(counts[tab]));
  const fits = fitTabs(size.widths, size.room, active);

  // Digits are equally wide, so a tab only changes size when its count gains or loses one.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const tabs = [...row.current!.children].slice(0, TABS.length) as HTMLElement[];
    setSize({ room: row.current!.offsetWidth, widths: tabs.map((tab) => tab.offsetWidth) });
  }, [isOpen, labels.map((label) => label.length).join()]);

  if (!isOpen) {
    const { title, Icon } = TABS[active];
    return (
      <Button title={`Show ${title} (${formatAltKey('M')})`} onClick={onToggle}>
        <Icon />
        <span>{labels[active]}</span>
      </Button>
    );
  }

  // Picking the tab that is already on screen has nowhere to go, so it puts the panel away.
  const pick = (tab: Tab) => {
    if (isTabHome(nav, tab)) onToggle();
    else send({ type: 'show-tab', tab });
  };

  return (
    <div ref={row} className={styles.tabs} {...tooltips}>
      {TABS.map(({ tab, title, Icon }, i) => (
        <Button
          key={tab}
          active={i === active}
          tooltip={title}
          hotkey={isTabHome(nav, tab) ? formatAltKey('M') : undefined}
          hidden={!fits[i]}
          onClick={() => pick(tab)}
        >
          <Icon />
          <span>{labels[i]}</span>
        </Button>
      ))}
      {fits.includes(false) && (
        <Menu title="More">
          {TABS.filter((_, i) => !fits[i]).map(({ tab, title, Icon }) => (
            <Row key={tab} onClick={() => pick(tab)}>
              <RowIcon>
                <Icon />
              </RowIcon>
              <RowName>{title}</RowName>
              <RowCount>{counts[tab]}</RowCount>
            </Row>
          ))}
        </Menu>
      )}
    </div>
  );
}
