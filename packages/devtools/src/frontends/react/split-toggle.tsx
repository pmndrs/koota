import { useActions, useHas } from '@koota/react';
import { navigationActions } from '../../navigation/actions';
import { SplitsGraphs } from '../../navigation/traits';
import { IsWide } from '../../panel/traits';
import { keptSettings } from './kept';
import { Button } from './ui/button';
import { SplitIcon } from './ui/icons';
import { usePanel } from './use-panel';

/** Switches a graph between all of the panel and a part of it, while there is room for both. */
export function SplitToggle() {
  const panel = usePanel();
  const isSplit = useHas(panel, SplitsGraphs);
  const { splitGraphs } = useActions(navigationActions);
  if (!useHas(panel, IsWide)) return null;

  return (
    <Button
      icon
      active={isSplit}
      tooltip="Side by side"
      onClick={() => {
        splitGraphs(!isSplit);
        keptSettings.keep({ splitsGraphs: !isSplit });
      }}
    >
      <SplitIcon />
    </Button>
  );
}
