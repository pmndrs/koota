import type { System, Tally } from '../../../systems/recording';
import {
  countQueryEntities,
  findLateReads,
  getAverageTime,
  getSystemName,
  getSystemSource,
  listCalled,
  readReads,
  readRemoves,
  readSystemQueries,
  readWrites,
} from '../../../systems/system-info';
import { formatSourceTitle } from '../../../source/source';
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
import { useAppWorld } from '../use-app-world';
import { SystemRow } from './system-row';
import { useLiveRecording } from './use-recording';

/** Rare work is still some, and only none is 0. */
function formatRate({ perSecond }: Tally) {
  if (perSecond > 0 && perSecond < 0.5) return 'under 1 a second';
  return `${formatCount(Math.round(perSecond))} a second`;
}

function WritesInfo() {
  return (
    <Info label="About writes">
      <InfoText>
        Traits that its queries hand over to be written, and any other that changed while it ran.
      </InfoText>
      <InfoNote>Read in a query marks a trait that is only read.</InfoNote>
    </Info>
  );
}

function ReadsInfo() {
  return (
    <Info label="About reads">
      <InfoText>
        Traits that its queries hand over only to be read. What it gets from a single entity does not
        show here.
      </InfoText>
      <InfoNote>Last frame: only systems that run later write it.</InfoNote>
    </Info>
  );
}

/** One system: how long it takes, and what it does to the world. */
export function SystemDetail({ system }: { system: System }) {
  const world = useAppWorld();
  const recording = useLiveRecording();
  const record = recording?.systems.get(system);
  if (!recording || !record) return null;

  const { times, spawned, destroyed } = record;
  const source = getSystemSource(system);
  const longest = Math.max(...times);
  const queries = readSystemQueries(recording, record);
  const removes = readRemoves(record);
  const writes = readWrites(recording, record);
  const reads = readReads(recording, record);
  const late = findLateReads(recording, record);
  const called = listCalled(recording.steps, record);

  const changes = [
    { name: 'spawns', Icon: AddIcon, tally: spawned },
    { name: 'destroys', Icon: DestroyIcon, tally: destroyed },
  ].filter(({ tally }) => tally.total > 0);

  return (
    <>
      <PageHeader>
        <PageTitle title={source && formatSourceTitle(source)}>{getSystemName(record)}</PageTitle>
        {source && <SourceAction source={source} />}
      </PageHeader>
      <PageBody>
        <PageFacts>
          {times.length > 0 && (
            <>
              <Fact label="time" title="Average of the last calls, with the systems it calls">
                {formatTime(getAverageTime(record))}
              </Fact>
              <Fact label="longest" title="Of the last calls">
                {formatTime(longest)}
              </Fact>
            </>
          )}
          {queries.length > 0 && (
            <Fact label="entities" title="Found by its queries">
              {formatCount(countQueryEntities(world, queries))}
            </Fact>
          )}
        </PageFacts>
        {times.length > 0 && (
          <PageFacts>
            <Fact plain label="last calls">
              <Strip
                bars
                parts={times.map((time, index) => ({ key: index, time, label: formatTime(time) }))}
              />
            </Fact>
          </PageFacts>
        )}

        {changes.length + removes.length > 0 && (
          <Section label="Changes">
            {changes.map(({ name, Icon, tally }) => (
              <Row key={name}>
                <RowIcon>
                  <Icon />
                </RowIcon>
                <RowName>{name}</RowName>
                <RowCount>{formatRate(tally)}</RowCount>
              </Row>
            ))}
            {removes.map((trait) => (
              <TraitRow key={trait.id} trait={trait}>
                <RowCount title="Taken from entities that live on, which adds to its churn">
                  removes
                </RowCount>
              </TraitRow>
            ))}
          </Section>
        )}

        {called.length > 0 && (
          <Section label="Calls" meta={called.length}>
            {called.map((record) => (
              <SystemRow key={record.id} record={record} />
            ))}
          </Section>
        )}

        {writes.length > 0 && (
          <Section label="Writes" meta={writes.length} info={<WritesInfo />}>
            {writes.map((trait) => (
              <TraitRow key={trait.id} trait={trait} />
            ))}
          </Section>
        )}

        {reads.length > 0 && (
          <Section label="Reads" meta={reads.length} info={<ReadsInfo />}>
            {reads.map((trait) => (
              <TraitRow key={trait.id} trait={trait}>
                {late.has(trait) && <RowCount>last frame</RowCount>}
              </TraitRow>
            ))}
          </Section>
        )}

        {queries.length > 0 && (
          <Section label="Queries" meta={queries.length} defaultOpen={false}>
            <QueryList queries={queries} />
          </Section>
        )}
      </PageBody>
    </>
  );
}
