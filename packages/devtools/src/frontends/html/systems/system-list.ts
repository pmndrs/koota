import type { Recording, Step, System, SystemRecord } from '../../../systems/recording';
import {
  findHot,
  findIdle,
  getAverageTime,
  getSystemName,
  listSteps,
  readTimeShares,
} from '../../../systems/system-info';
import { followRecording } from '../app-data';
import { getNavigation } from '../navigation';
import { h } from '../ui/element';
import { formatPercent } from '../ui/format-count';
import { formatTime } from '../ui/format-time';
import { HotIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { Fact, PageBody, PageFacts, PageHeader } from '../ui/page';
import { derive } from '../ui/refresh';
import { Empty, RowMeta, RowToggle } from '../ui/row';
import { Strip, type StripPart } from '../ui/strip';
import { TextInput } from '../ui/text-input';
import { type Child, each, when } from '../ui/view';
import styles from './system-list.module.css';
import { SystemRow } from './system-row';

interface Item {
  record: SystemRecord;
  depth: number;
  /** Where it is in the schedule. A search leaves out the systems around it, and with them this. */
  step?: Step;
}

const readSchedule = (recording: Recording) => {
  const { systems, steps, measures } = recording;
  return {
    systems,
    steps,
    measures,
    hot: findHot(steps),
    idle: findIdle(recording),
    isRunning: listSteps(steps).some(({ step }) => step.calls.perSecond > 0),
  };
};

function listItems(
  schedule: ReturnType<typeof readSchedule> | undefined,
  filter: string,
  closed: ReadonlySet<System>
): Item[] {
  if (!schedule) return [];
  if (filter) {
    return [...schedule.systems.values()]
      .filter((record) => getSystemName(record).toLowerCase().includes(filter))
      .map((record) => ({ record, depth: 0 }));
  }
  return listSteps(schedule.steps, closed).map(({ step, depth }) => ({
    record: step.record,
    depth,
    step,
  }));
}

/** How many times the system above calls it each time it runs itself. */
function countRepeats({ calls, parent }: Step): number {
  if (!parent?.parent || parent.calls.perSecond === 0) return 0;
  return Math.round(calls.perSecond / parent.calls.perSecond);
}

/** The schedule of the app: every system below the one that calls it, in the order they run. */
export function SystemList(): Child {
  const text = createKeptState('search', '');
  const closed = createKeptState<ReadonlySet<System>>('closed', new Set());
  const getFilter = () => text().trim().toLowerCase();
  const getSchedule = followRecording(readSchedule);
  const getItems = derive(() => [getSchedule(), getFilter(), closed()], listItems);

  const toggle = (system: System) => {
    const next = new Set(closed());
    if (!next.delete(system)) next.add(system);
    closed.set(next);
  };

  const buildRow = ({ record, depth, step }: Item, item: () => Item) => {
    const { system } = record;
    const getHeat = () => getSchedule()?.hot.get(record);
    const getRepeats = () => {
      const { step } = item();
      return step ? countRepeats(step) : 0;
    };
    const tellIdle = () => {
      const schedule = getSchedule();
      if (schedule?.isRunning && item().step?.calls.perSecond === 0) return 'Not running';
      return schedule?.idle.has(record.id) ? 'Its queries find nothing' : undefined;
    };

    return SystemRow(
      {
        record,
        depth,
        idle: tellIdle,
        toggle:
          step &&
          step.steps.length > 0 &&
          RowToggle({ open: () => !closed().has(system), onclick: () => toggle(system) }),
      },
      when(
        () => getHeat() !== undefined,
        () =>
          h(
            'span',
            {
              role: 'img',
              'aria-label': 'Hot',
              class: styles.hot,
              title: () => `Hot, with ${formatPercent(getHeat() ?? 0)} of the time by itself`,
            },
            HotIcon({ size: 10 })
          )
      ),
      when(
        () => getRepeats() > 1,
        () => RowMeta(() => `${getRepeats()}×`, { title: 'Calls each time' })
      )
    );
  };

  return [
    PageHeader({}, TextInput({ text, placeholder: 'Search systems' })),
    PageBody({}, () => [
      when(
        () => getFilter() === '' && getSchedule()?.measures && getSchedule()!.steps.length > 0,
        TimeStrip
      ),
      when(
        () => getSchedule() !== undefined && getItems().length === 0,
        () => Empty(() => (getFilter() ? 'No systems' : 'No system has run'))
      ),
      // A system can be called at several places, so its own is the only thing unique to a row.
      each(
        getItems,
        (_, index) => index,
        (_, item) =>
          when(
            () => [item().record.id, item().depth, !!item().step?.steps.length].join(),
            () => buildRow(item(), item)
          )
      ),
    ]),
  ];
}

/** How much of the time each system takes by itself, in the order they run. */
function TimeStrip(): Child {
  const { openSystem } = getNavigation();
  const getParts = followRecording(({ steps }) =>
    readTimeShares(steps).map(({ step: { record }, share }, index): StripPart => {
      const name = getSystemName(record);
      return {
        key: `${index}:${record.id}`,
        time: share,
        name,
        label: name,
        detail: `${formatTime(getAverageTime(record))}, ${formatPercent(share)} of the time`,
        onclick: () => openSystem(record.system),
      };
    })
  );
  return PageFacts(Fact('time by system', Strip({ parts: () => getParts() ?? [] }), { plain: true }));
}
