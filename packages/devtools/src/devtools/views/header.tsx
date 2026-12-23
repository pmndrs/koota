import type { Tab } from '../state/nav';
import { Button } from '../ui/button';
import { EntityIcon, GraphIcon, TraitIcon, WorldIcon } from '../ui/icons';
import styles from './header.module.css';

const TABS = [
  { tab: 'worlds', title: 'Worlds', Icon: WorldIcon },
  { tab: 'entities', title: 'Entities', Icon: EntityIcon },
  { tab: 'traits', title: 'Traits', Icon: TraitIcon },
  { tab: 'graph', title: 'Relation Graph', Icon: GraphIcon },
] as const;

interface HeaderProps {
  tab: Tab;
  counts: Record<Tab, number>;
  onShowTab: (tab: Tab) => void;
}

export function Header({ tab, counts, onShowTab }: HeaderProps) {
  return (
    <div className={styles.tabs}>
      {TABS.map(({ tab: target, title, Icon }) => (
        <Button key={target} active={tab === target} title={title} onClick={() => onShowTab(target)}>
          <Icon />
          <span>{counts[target]}</span>
        </Button>
      ))}
    </div>
  );
}
