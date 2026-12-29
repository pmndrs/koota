import { graphActions } from '../../../graph/actions';
import { getDevtools } from '../panel';
import { Button } from '../ui/button';
import { FitIcon, ResetIcon } from '../ui/icons';
import { type Child, when } from '../ui/view';

/** What the header of a page with a graph has for it. */
export function GraphButtons(): Child {
  const { fit, hasMovedNodes, resetNodes } = graphActions(getDevtools());
  return [
    when(hasMovedNodes, () =>
      Button({ icon: true, tooltip: 'Reset layout', onclick: () => resetNodes() }, ResetIcon())
    ),
    Button({ icon: true, tooltip: 'Fit to view', onclick: () => fit() }, FitIcon()),
  ];
}
