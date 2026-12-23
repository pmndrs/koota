import type { World } from '@koota/core';
import { VirtualList } from '../../ui/virtual-list';
import { WorldRow } from './world-row';

interface WorldListProps {
  worlds: World[];
  activeWorld: World;
}

/** Every world the app handed over; there can be thousands, so rows are virtualized. */
export function WorldList({ worlds, activeWorld }: WorldListProps) {
  return (
    <VirtualList
      items={worlds}
      keyOf={(world) => world.id}
      renderRow={(world) => <WorldRow world={world} active={world === activeWorld} />}
      emptyMessage="No worlds yet"
    />
  );
}
