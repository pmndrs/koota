import { useActions } from '@koota/react';
import { navigationActions } from '../../../navigation/actions';
import type { Step, System } from '../../../systems/recording';
import {
  findHot,
  getAverageTime,
  getSystemName,
  listSteps,
  readTimeShares,
} from '../../../systems/system-info';
import { formatPercent } from '../ui/format-count';
import { formatTime } from '../ui/format-time';
import { Fact, PageBody, PageFacts, PageHeader } from '../ui/page';
import { Empty, RowMeta, RowToggle } from '../ui/row';
import { HotIcon } from '../ui/icons';
import { Strip } from '../ui/strip';
import { TextInput } from '../ui/text-input';
import { useKeptState } from '../ui/use-kept-state';
import styles from './system-list.module.css';
import { SystemRow } from './system-row';
import { useRecording } from './use-recording';

/** The schedule of the app: every system below the one that calls it, in the order they run. */
export function SystemList() {
  const { openSystem } = useActions(navigationActions);
  const recording = useRecording();
  const [text, setText] = useKeptState('search', '');
  const [closed, setClosed] = useKeptState<ReadonlySet<System>>('closed', new Set());

  const steps = recording?.steps ?? [];
  const isRunning = listSteps(steps).some(({ step }) => step.calls.perSecond > 0);
  const hot = findHot(steps);
  const filter = text.trim().toLowerCase();
  // What matches a search is listed flat, since the systems around it are left out.
  const rows = filter
    ? [...(recording?.systems.values() ?? [])]
        .filter((record) => getSystemName(record).toLowerCase().includes(filter))
        .map((record) => ({ step: undefined, record, depth: 0 }))
    : listSteps(steps, closed).map((row) => ({ ...row, record: row.step.record }));

  const toggle = (system: System) => {
    const next = new Set(closed);
    if (!next.delete(system)) next.add(system);
    setClosed(next);
  };

  /** How many times the system above calls it each time it runs itself. */
  const countRepeats = ({ calls, parent }: Step) =>
    parent?.parent ? Math.round(calls.perSecond / parent.calls.perSecond) || 0 : 0;

  return (
    <>
      <PageHeader>
        <TextInput value={text} onChange={setText} placeholder="Search systems" />
      </PageHeader>
      <PageBody>
        {recording?.measures && !filter && steps.length > 0 && (
          <PageFacts>
            <Fact plain label="time by system">
              <Strip
                parts={readTimeShares(steps).map(({ step: { record }, share }, index) => ({
                  key: index,
                  time: share,
                  name: getSystemName(record),
                  label: (
                    <>
                      <div>{getSystemName(record)}</div>
                      <div className={styles.share}>
                        {formatTime(getAverageTime(record))}, {formatPercent(share)} of the time
                      </div>
                    </>
                  ),
                  onClick: () => openSystem(record.system),
                }))}
              />
            </Fact>
          </PageFacts>
        )}

        {recording && rows.length === 0 && (
          <Empty>{filter ? 'No systems' : 'No system has run'}</Empty>
        )}

        {rows.map(({ step, record, depth }, index) => {
          const { system } = record;
          const repeats = step ? countRepeats(step) : 0;
          const share = hot.get(record);
          return (
            <SystemRow
              key={index}
              record={record}
              depth={depth}
              quiet={isRunning && step?.calls.perSecond === 0}
              toggle={
                step &&
                step.steps.length > 0 && (
                  <RowToggle open={!closed.has(system)} onClick={() => toggle(system)} />
                )
              }
            >
              {share && (
                <span
                  role="img"
                  aria-label="Hot"
                  className={styles.hot}
                  title={`Hot, with ${formatPercent(share)} of the time by itself`}
                >
                  <HotIcon size={10} />
                </span>
              )}
              {repeats > 1 && <RowMeta title="Calls each time">{repeats}×</RowMeta>}
            </SystemRow>
          );
        })}
      </PageBody>
    </>
  );
}
