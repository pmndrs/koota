import { AppWorlds } from '../../../worlds/traits';
import { getPanel } from '../../../panel/panel';
import { followList } from '../app-data';
import { getDevtools } from '../panel';
import { PageBody } from '../ui/page';
import type { Child } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
import { WorldRow } from './world-row';

/** Every world the app handed over. There can be thousands, so only the rows in view are there. */
export function WorldList(): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  return PageBody({}, () =>
    VirtualList(
      {
        items: followList(() => world.get(panel, AppWorlds)!.toArray()),
        keyOf: (appWorld) => appWorld,
        emptyMessage: 'No worlds',
      },
      WorldRow
    )
  );
}
