import type { Trait, World } from '@koota/core';
import { type ReactNode, type SyntheticEvent, useMemo, useState } from 'react';
import { readArchetypeGroups, sortArchetypeTraits } from '../../../archetypes/archetype-groups';
import type { Archetype } from '../../../archetypes/archetypes';
import { readSparseSize, sumSizes } from '../../../storage/memory';
import { getEntities, type StorageBox } from '../../../storage/storage';
import {
  compareTraitNames,
  getTraitName,
  getTraitStorage,
  getTraitType,
} from '../../../traits/trait-info';
import { useNavigation } from '../use-navigation';
import {
  useEntityCount,
  useLinkCount,
  useLive,
  useSparseShares,
  useSparseTraits,
  useStorageSizes,
  useStorageStrip,
  useTraitCount,
  useWorldTables,
} from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Marks, TableBar } from '../ui/bar';
import { formatAmount, formatCount } from '../ui/format-count';
import { formatSize, withSize } from '../ui/format-size';
import { Info, InfoNote, InfoText } from '../ui/info';
import { Fact, PageFacts, Section } from '../ui/page';
import { Row, RowCount, RowKey, RowMeta } from '../ui/row';
import { Tooltip } from '../ui/tooltip';
import { ArchetypeList } from '../archetypes/archetype-list';
import { describeSparse, SparseInfo } from '../traits/sparse';
import { TraitRow } from '../traits/trait-row';
import { WorldChurn } from './world-churn';
import styles from './world-storage.module.css';

const joinNames = (traits: Trait[]) => traits.map(getTraitName).join(', ') || 'No table traits';

/** Names what a box of the strip stands for. */
function nameTables(world: World, tables: Archetype[]) {
  if (tables.length === 1) return joinNames(sortArchetypeTraits(world, tables[0]));
  if (tables.every(({ entities }) => entities.length === 0)) return `${tables.length} empty tables`;

  const { stored } = readArchetypeGroups(world);
  const group = stored.find(({ archetypes }) => archetypes.includes(tables[0]));
  const isOneKind = group && tables.every((table) => group.archetypes.includes(table));
  return `${isOneKind ? `${joinNames(group.shared)}, ` : ''}${tables.length} smaller tables`;
}

function describeRows(rows: number, capacity: number) {
  const text = formatAmount(rows, 'row');
  return capacity > rows ? `${text}, ${formatCount(capacity - rows)} spare` : text;
}

/**
 * How the world stores its entities: in short, as a diagram of the tables, and then the tables, the
 * sparse traits and the traits that may become sparse one by one. Each part follows its own values,
 * since entities can come and go all the time.
 */
export function WorldStorage() {
  const world = useAppWorld();
  const tables = useWorldTables(world);
  const sparse = useSparseTraits(world);

  return (
    <>
      <PageFacts>
        <Fact label="id">{world.id}</Fact>
        <TablesFact tables={tables} />
        <Fact label="sparse" title="Traits kept by entity id, outside of the tables">
          {formatCount(sparse.length)}
        </Fact>
        <SizeFact />
      </PageFacts>
      <PageFacts>
        <Fact plain label="storage">
          <StorageStrip />
        </Fact>
      </PageFacts>
      <Section label="Tables" meta={tables.length} info={<TableInfo />} defaultOpen={false}>
        <ArchetypeList archetypes={tables} />
      </Section>
      {sparse.length > 0 && (
        <Section label="Sparse" meta={sparse.length} info={<SparseInfo />} defaultOpen={false}>
          <SparseList traits={sparse} />
        </Section>
      )}
      <WorldChurn />
    </>
  );
}

function TablesFact({ tables }: { tables: Archetype[] }) {
  const empty = useLive(() => tables.filter(({ entities }) => entities.length === 0).length);
  return (
    <Fact label="tables" title={empty > 0 ? `${formatCount(empty)} of them empty` : undefined}>
      {formatCount(tables.length)}
    </Fact>
  );
}

function SizeFact() {
  const { tables, sparse } = useStorageSizes(useAppWorld());
  const size = sumSizes([tables, sparse]);
  if (size.bytes === 0) return null;

  const parts = `${formatSize(tables)} in tables, ${formatSize(sparse)} sparse`;
  return (
    <Fact label="size" title={sparse.bytes > 0 ? parts : undefined}>
      {formatSize(size)}
    </Fact>
  );
}

function countRoom(boxes: StorageBox[]) {
  return boxes.reduce((sum, { capacity }) => sum + capacity, 0);
}

/**
 * A box for each table, as wide as its room and next to the other tables of its kind. Every
 * diagram of the same boxes lines up with the others.
 */
function StorageBoxes(props: { strip: StorageBox[][]; children: (box: StorageBox) => ReactNode }) {
  return (
    <span className={styles.boxes}>
      {props.strip.map((boxes) => (
        <span
          key={boxes[0].tables[0].id}
          className={styles.group}
          style={{ flexGrow: countRoom(boxes) }}
        >
          {boxes.map((box) => (
            <span key={box.tables[0].id} style={{ flexGrow: box.capacity }}>
              {props.children(box)}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

/** The box that the mouse is on, and whether it is on the sparse traits of the entities in it. */
interface Pointed {
  anchor: HTMLElement;
  box: StorageBox;
  isSparse: boolean;
}

/** How full every table is. */
function StorageStrip() {
  const strip = useStorageStrip(useAppWorld());
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const room = countRoom(strip.flat());

  return (
    <div onMouseLeave={() => setPointed(null)}>
      <StorageBoxes strip={strip}>
        {(box) => (
          // Once the boxes move they are other ones, and the mouse may be on none of them.
          <TableBox
            box={box}
            room={room}
            pointed={pointed?.box === box ? pointed : null}
            onPoint={setPointed}
          />
        )}
      </StorageBoxes>
    </div>
  );
}

interface TableBoxProps {
  box: StorageBox;
  /** The rows of all boxes together. */
  room: number;
  pointed: Pointed | null;
  onPoint: (pointed: Pointed | null) => void;
}

/**
 * How full a table is. The line below it runs over the same rows and is marked where the entity
 * also has a sparse trait.
 */
function TableBox({ box, room, pointed, onPoint }: TableBoxProps) {
  const world = useAppWorld();
  const { openArchetype, showTab } = useNavigation();
  const { tables, capacity } = box;
  const rows = useEntityCount(tables);
  const shares = useSparseShares(world, tables, room);
  const name = useMemo(() => nameTables(world, tables), [world, tables]);
  const text = describeRows(rows, capacity);
  const hasSparse = shares.some((share) => share > 0);

  const open = () => {
    if (tables.length === 1) openArchetype(tables[0]);
    else showTab('archetypes');
  };
  const point = (e: SyntheticEvent<HTMLElement>) => {
    const isSparse = (e.target as Element).closest('[data-part=marks]') !== null;
    if (pointed?.isSparse === isSparse) return;
    onPoint({ anchor: e.currentTarget, box, isSparse });
  };

  return (
    <button
      aria-label={`${name}, ${text}`}
      className={styles.box}
      onClick={open}
      onMouseMove={point}
      onFocus={point}
      onBlur={() => onPoint(null)}
    >
      <TableBar
        used={rows}
        capacity={capacity}
        slices={tables.length}
        marks={hasSparse && <Marks shares={shares} length={rows / capacity} />}
        lit={pointed ? (pointed.isSparse ? ['marks'] : ['used', 'spare']) : undefined}
      />
      {pointed && (
        <Tooltip anchor={pointed.anchor} now>
          {pointed.isSparse && hasSparse ? (
            describeSparse(world, getEntities(tables))
          ) : (
            <>
              <div>{name}</div>
              <div className={styles.rows}>{text}</div>
            </>
          )}
        </Tooltip>
      )}
    </button>
  );
}

function TableInfo() {
  return (
    <Info label="About tables">
      <InfoText>
        Entities with the same traits share a table. It is fast to query, but adding or removing a
        trait moves the entity.
      </InfoText>
      <InfoNote>Blue is in use, grey is spare room.</InfoNote>
    </Info>
  );
}

/** Each sparse trait with a diagram of the storage that is marked where entities have it. */
function SparseList({ traits }: { traits: Trait[] }) {
  const strip = useStorageStrip(useAppWorld());
  return [...traits]
    .sort(compareTraitNames)
    .map((trait) => <SparseRow key={trait.id} trait={trait} strip={strip} />);
}

function SparseRow({ trait, strip }: { trait: Trait; strip: StorageBox[][] }) {
  const world = useAppWorld();
  const count = useTraitCount(world, trait);
  const room = countRoom(strip.flat());

  return (
    <>
      <TraitRow
        trait={trait}
        bar={
          <StorageBoxes strip={strip}>
            {(box) => <BoxMarks box={box} room={room} trait={trait} />}
          </StorageBoxes>
        }
      >
        {getTraitStorage(world, trait) === 'moved to sparse' && (
          <RowMeta title="Koota moved it out of the tables, since it churned">moved here</RowMeta>
        )}
        <RowCount title={withSize('Kept by entity id', readSparseSize(world, trait))}>
          {count}
        </RowCount>
      </TraitRow>
      {getTraitType(trait) === 'rel' && <LinkRow trait={trait} count={count} />}
    </>
  );
}

function BoxMarks({ box, room, trait }: { box: StorageBox; room: number; trait: Trait }) {
  const shares = useSparseShares(useAppWorld(), box.tables, room, trait);
  return <Marks shares={shares} length={useEntityCount(box.tables) / box.capacity} />;
}

/** An entity can be linked to many others by one relation. */
function LinkRow({ trait, count }: { trait: Trait; count: number }) {
  const links = useLinkCount(useAppWorld(), trait);
  if (links <= count) return null;

  return (
    <Row>
      <span className={styles.badge} />
      <RowKey>links</RowKey>
      <RowCount>{links}</RowCount>
    </Row>
  );
}
