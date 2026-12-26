import type { ReactNode } from 'react';
import { ShowsSystem } from '../../../navigation/traits';
import { useNavigation, usePicked } from '../use-navigation';
import type { SystemRecord } from '../../../systems/recording';
import { getAverageTime, getSystemName, getSystemSource } from '../../../systems/system-info';
import { formatSourceTitle } from '../../../source/source';
import { formatTime } from '../ui/format-time';
import { SystemIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';

interface SystemRowProps {
  record: SystemRecord;
  depth?: number;
  /** For a system that has stopped running. */
  quiet?: boolean;
  /** The arrow of a system with others below it, in place of its icon. */
  toggle?: ReactNode;
  /** What the list has to say about the system, after its name. */
  children?: ReactNode;
}

export function SystemRow({ record, depth, quiet, toggle, children }: SystemRowProps) {
  const { openSystem } = useNavigation();
  const source = getSystemSource(record.system);

  return (
    <Row
      active={usePicked(ShowsSystem)?.system === record.system}
      depth={depth}
      onClick={() => openSystem(record.system)}
      title={source && formatSourceTitle(source)}
    >
      {toggle || (
        <RowIcon>
          <SystemIcon />
        </RowIcon>
      )}
      <RowName quiet={quiet}>{getSystemName(record)}</RowName>
      {children}
      {record.times.length > 0 && (
        <RowCount title="Average of the last calls">{formatTime(getAverageTime(record))}</RowCount>
      )}
    </Row>
  );
}
