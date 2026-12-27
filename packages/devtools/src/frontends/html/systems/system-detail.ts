import type { Trait } from '@koota/core';
import { formatSourceTitle } from '../../../source/source';
import type { Recording, System, SystemRecord, Tally } from '../../../systems/recording';
import {
  countQueryEntities,
  findLateReads,
  getAverageTime,
  getSystemName,
  getSystemSource,
  listCalled,
  readAdds,
  readReads,
  readRemoves,
  readSystemQueries,
  readWrites,
} from '../../../systems/system-info';
import { followRecording } from '../app-data';
import { getAppWorld } from '../app-world';
import { PageTitle } from '../page-title';
import { QueryList } from '../queries/query-list';
import { SourceAction } from '../source/source-action';
import { TraitRow } from '../traits/trait-row';
import { formatCount } from '../ui/format-count';
import { formatTime } from '../ui/format-time';
import { AddIcon, DestroyIcon } from '../ui/icons';
import { Info, InfoNote, InfoText } from '../ui/info';
import { Fact, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';
import { Strip } from '../ui/strip';
import { type Child, each, when } from '../ui/view';
import { SystemRow } from './system-row';

/** Rare work is still some, and only none is 0. */
function formatRate({ perSecond }: Tally) {
  if (perSecond > 0 && perSecond < 0.5) return 'under 1 a second';
  return `${formatCount(Math.round(perSecond))} a second`;
}

function WritesInfo(): Child {
  return Info('About writes', () => [
    InfoText(
      'Traits that its queries hand over to be written, and those that its code sets in any other ',
      'way.'
    ),
    InfoNote('Read in a query marks a trait that is only read.'),
  ]);
}

function ReadsInfo(): Child {
  return Info('About reads', () => [
    InfoText(
      'Traits that its queries hand over only to be read, and those that its code gets from an ',
      'entity or the world.'
    ),
    InfoNote('Last frame: only systems that run later write it.'),
  ]);
}

/** One system: how long it takes, and what it does to the world. */
export function SystemDetail(system: System): Child {
  const getRecord = followRecording(({ systems }) => systems.get(system));
  return when(getRecord, SystemPage);
}

const readAll = (recording: Recording, record: SystemRecord) => ({
  times: [...record.times],
  spawned: formatRate(record.spawned),
  destroyed: formatRate(record.destroyed),
  queries: readSystemQueries(recording, record),
  adds: readAdds(record),
  removes: readRemoves(record),
  writes: readWrites(recording, record),
  reads: readReads(recording, record),
  late: findLateReads(recording, record),
  called: listCalled(recording.steps, record),
});

function SystemPage(record: SystemRecord): Child {
  const world = getAppWorld();
  const source = getSystemSource(record.system);
  const follow = followRecording((recording) => readAll(recording, record));
  let last: ReturnType<typeof readAll>;
  /** The page goes with the recording, which is there for as long as it shows. */
  const read = () => (last = follow() ?? last);

  return [
    PageHeader(
      {},
      PageTitle(getSystemName(record), source && formatSourceTitle(source)),
      source && SourceAction(source)
    ),
    PageBody({}, () => [
      PageFacts(
        when(
          () => read().times.length > 0,
          () => [
            Fact('time', () => formatTime(getAverageTime(read())), {
              title: 'Average of the last calls, with the systems it calls',
            }),
            Fact('longest', () => formatTime(Math.max(...read().times)), {
              title: 'Of the last calls',
            }),
          ]
        ),
        when(
          () => read().queries.length > 0,
          () =>
            Fact('entities', () => formatCount(countQueryEntities(world, read().queries)), {
              title: 'Found by its queries',
            })
        )
      ),
      when(
        () => read().times.length > 0,
        () =>
          PageFacts(
            Fact(
              'last calls',
              CallStrip(() => read().times),
              { plain: true }
            )
          )
      ),

      when(
        () =>
          record.spawned.total + record.destroyed.total + read().adds.length + read().removes.length >
          0,
        () =>
          Section({ label: 'Changes' }, () => [
            when(
              () => record.spawned.total > 0,
              () => RateRow(AddIcon(), 'spawns', () => read().spawned)
            ),
            when(
              () => record.destroyed.total > 0,
              () => RateRow(DestroyIcon(), 'destroys', () => read().destroyed)
            ),
            TraitRows(
              () => read().adds,
              () => RowCount('adds', { title: 'Given to entities, new ones as well' })
            ),
            TraitRows(
              () => read().removes,
              () =>
                RowCount('removes', {
                  title: 'Taken from entities that live on, which adds to its churn',
                })
            ),
          ])
      ),

      when(
        () => read().called.length > 0,
        () =>
          Section({ label: 'Calls', meta: () => read().called.length }, () =>
            each(
              () => read().called,
              ({ id }) => id,
              (record) => SystemRow({ record })
            )
          )
      ),

      when(
        () => read().writes.length > 0,
        () =>
          Section({ label: 'Writes', meta: () => read().writes.length, info: WritesInfo() }, () =>
            TraitRows(() => read().writes)
          )
      ),

      when(
        () => read().reads.length > 0,
        () =>
          Section({ label: 'Reads', meta: () => read().reads.length, info: ReadsInfo() }, () =>
            TraitRows(
              () => read().reads,
              (trait) =>
                when(
                  () => read().late.has(trait),
                  () => RowCount('last frame')
                )
            )
          )
      ),

      when(
        () => read().queries.length > 0,
        () =>
          Section({ label: 'Queries', meta: () => read().queries.length, defaultOpen: false }, () =>
            QueryList(() => read().queries)
          )
      ),
    ]),
  ];
}

/** How long each of the last calls took. */
function CallStrip(times: () => number[]): HTMLElement {
  const parts = () => times().map((time, key) => ({ key, time, label: formatTime(time) }));
  return Strip({ bars: true, parts });
}

function RateRow(icon: Child, name: string, rate: () => string): HTMLElement {
  return Row({}, RowIcon(icon), RowName(name), RowCount(rate));
}

function TraitRows(traits: () => Trait[], tell?: (trait: Trait) => Child): Child {
  return each(
    traits,
    (trait) => trait,
    (trait) => TraitRow({ trait }, tell?.(trait))
  );
}
