import { ShowsSystem } from '../../../navigation/traits';
import { formatSourceTitle } from '../../../source/source';
import type { SystemRecord } from '../../../systems/recording';
import { getAverageTime, getSystemName, getSystemSource } from '../../../systems/system-info';
import { followRecording } from '../app-data';
import { followPicked, getNavigation } from '../navigation';
import { formatTime } from '../ui/format-time';
import { SystemIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';
import { type Child, when } from '../ui/view';

interface SystemRowProps {
  record: SystemRecord;
  depth?: number;
  /** Why it does nothing right now, which greys it out. */
  idle?: () => string | undefined;
  /** The arrow of a system with others below it, in place of its icon. */
  toggle?: Child;
}

/** A system, with what the list has to say about it after its name. */
export function SystemRow(
  { record, depth, idle, toggle }: SystemRowProps,
  ...children: Child[]
): HTMLElement {
  const { system } = record;
  const { openSystem } = getNavigation();
  const picked = followPicked(ShowsSystem);
  const source = getSystemSource(system);
  const getTime = followRecording(() => record.times.length > 0 && getAverageTime(record));

  return Row(
    {
      active: () => picked()?.system === system,
      depth,
      onclick: () => openSystem(system),
      title: source && formatSourceTitle(source),
    },
    toggle || RowIcon(SystemIcon()),
    RowName(getSystemName(record), { quiet: () => !!idle?.(), title: idle }),
    ...children,
    when(
      () => typeof getTime() === 'number',
      () => RowCount(() => formatTime(getTime() || 0), { title: 'Average of the last calls' })
    )
  );
}
