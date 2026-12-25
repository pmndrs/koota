import { useTrait } from '@koota/react';
import { AppWorlds } from '../../../worlds/traits';
import { VirtualList } from '../ui/virtual-list';
import { usePanel } from '../use-panel';
import { WorldRow } from './world-row';

/** Every world the app handed over. There can be thousands, so rows are virtualized. */
export function WorldList() {
  return (
    <VirtualList
      items={useTrait(usePanel(), AppWorlds)!}
      keyOf={(appWorld) => appWorld}
      renderRow={(appWorld) => <WorldRow appWorld={appWorld} />}
      emptyMessage="No worlds yet"
    />
  );
}
