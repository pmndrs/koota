import { navigationActions } from '../../navigation/actions';
import { SplitsGraphs } from '../../navigation/traits';
import { getPanel } from '../../panel/panel';
import { IsWide } from '../../panel/traits';
import { keptSettings } from './kept';
import { getDevtools } from './panel';
import { Button } from './ui/button';
import { SplitIcon } from './ui/icons';
import { type Child, when } from './ui/view';

/** Switches a graph between all of the panel and a part of it, while there is room for both. */
export function SplitToggle(): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  const isSplit = () => world.has(panel, SplitsGraphs);

  return when(
    () => world.has(panel, IsWide),
    () =>
      Button(
        {
          icon: true,
          active: isSplit,
          tooltip: 'Side by side',
          onclick: () => {
            const splitsGraphs = !isSplit();
            navigationActions(world).splitGraphs(splitsGraphs);
            keptSettings.keep({ splitsGraphs });
          },
        },
        SplitIcon()
      )
  );
}
