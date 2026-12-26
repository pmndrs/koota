import type { Entity, Trait, World } from '@koota/core';
import { useActions } from '@koota/react';
import { Fragment, type ReactNode, type SyntheticEvent, useMemo, useState } from 'react';
import { getArchetypeName, readArchetypeGroups } from '../../../archetypes/archetype-groups';
import type { Archetype } from '../../../archetypes/archetypes';
import { createSparseTest, readSparseCounts } from '../../../entities/membership';
import { readSparseSize, sumSizes } from '../../../storage/memory';
import {
  findHolders,
  readLinkCount,
  readStorageStrip,
  type StorageBox,
} from '../../../storage/storage';
import { getTraitName, getTraitStorage, getTraitType } from '../../../traits/trait-info';
import { navigationActions } from '../../../navigation/actions';
import { useWorldStorage } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Bar, Marks } from '../ui/bar';
import { cx } from '../ui/cx';
import { formatAmount, formatCount } from '../ui/format-count';
import { formatSize, withSize } from '../ui/format-size';
import { Info, InfoNote, InfoText } from '../ui/info';
import { Fact, PageFacts, Section } from '../ui/page';
import { Row, RowCount, RowKey, RowMeta } from '../ui/row';
import { Tooltip } from '../ui/tooltip';
import { ArchetypeList } from '../archetypes/archetype-list';
import { TraitRow } from '../traits/trait-row';
import { WorldChurn } from './world-churn';
import styles from './world-storage.module.css';

/** Names what a box of the strip stands for. */
function nameTables(world: World, tables: Archetype[]) {
  if (tables.length === 1) return getArchetypeName(world, tables[0]).label;
  if (tables.every(({ entities }) => entities.length === 0)) return `${tables.length} empty tables`;

  const { stored } = readArchetypeGroups(world);
  const group = stored.find(({ archetypes }) => archetypes.includes(tables[0]));
  const isOneKind = group && tables.every((table) => group.archetypes.includes(table));
  return `${isOneKind ? `${group.name}, ` : ''}${tables.length} smaller tables`;
}

function describeTables(world: World, tables: Archetype[]) {
  const rows = tables.reduce((sum, { entities }) => sum + entities.length, 0);
  const spare = tables.reduce((sum, { capacity }) => sum + capacity, 0) - rows;
  const text = `${nameTables(world, tables)}, ${formatAmount(rows, 'row')}`;
  return spare > 0 ? `${text}, ${formatCount(spare)} spare` : text;
}

/** The sparse traits of the entities in some tables, by the one that most of them have. */
function describeSparse(world: World, tables: Archetype[]) {
  const entities = tables.flatMap(({ entities }) => entities);
  const [[trait, count], ...others] = readSparseCounts(world, entities);
  const text = `${getTraitName(trait)}, ${formatCount(count)} of ${formatAmount(entities.length, 'row')}`;
  return others.length > 0 ? `${text}, ${formatAmount(others.length, 'more trait')}` : text;
}

/** The box that the mouse is on, and whether it is on the sparse traits of the entities in it. */
interface Pointed {
  box: HTMLElement;
  /** How the boxes lay then. Once they move, the mouse may be on another one. */
  layout: string;
  tables: Archetype[];
  isSparse: boolean;
}

/**
 * How the world stores its entities: in short, as a diagram of the tables, and then the tables, the
 * sparse traits and the traits that may become sparse one by one.
 */
export function WorldStorage() {
  const world = useAppWorld();
  const { tables, sparse, tableSize, sparseSize } = useWorldStorage(world);
  const empty = tables.filter(({ entities }) => entities.length === 0);
  const size = sumSizes([tableSize, sparseSize]);
  const strip = useMemo(() => readStorageStrip(world, tables), [world, tables]);

  return (
    <>
      <PageFacts>
        <Fact label="id">{world.id}</Fact>
        <Fact
          label="tables"
          title={empty.length > 0 ? `${formatCount(empty.length)} of them empty` : undefined}
        >
          {formatCount(tables.length)}
        </Fact>
        <Fact label="sparse" title="Traits kept by entity id, outside of the tables">
          {formatCount(sparse.length)}
        </Fact>
        {size.bytes > 0 && (
          <Fact
            label="size"
            title={
              sparseSize.bytes > 0
                ? `${formatSize(tableSize)} in tables, ${formatSize(sparseSize)} sparse`
                : undefined
            }
          >
            {formatSize(size)}
          </Fact>
        )}
      </PageFacts>
      <PageFacts>
        <Fact plain label="storage">
          <StorageStrip strip={strip} />
        </Fact>
      </PageFacts>
      <Section label="Tables" meta={tables.length} info={<TableInfo />} defaultOpen={false}>
        <ArchetypeList archetypes={tables} />
      </Section>
      {sparse.length > 0 && (
        <Section label="Sparse" meta={sparse.length} info={<SparseInfo />} defaultOpen={false}>
          <SparseList traits={sparse} strip={strip} />
        </Section>
      )}
      <WorldChurn />
    </>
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

/** Marks the rows of a box that pass a test, and counts them. */
function markBox({ entities, capacity }: StorageBox, room: number, isHolder: (e: Entity) => boolean) {
  const { count, shares } = findHolders(entities, isHolder, entities.length / room);
  return { count, marks: <Marks shares={shares} length={entities.length / capacity} /> };
}

/**
 * How full every table is. The line below a box runs over the same rows and is marked where the
 * entity also has a sparse trait.
 */
function StorageStrip({ strip }: { strip: StorageBox[][] }) {
  const world = useAppWorld();
  const { openArchetype, showTab } = useActions(navigationActions);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const isSparse = createSparseTest(world);
  const room = countRoom(strip.flat());
  const layout = strip
    .flat()
    .map(({ tables, capacity }) => `${tables[0].id}:${capacity}`)
    .join();
  const lit = pointed?.layout === layout ? pointed : null;

  const open = (tables: Archetype[]) => {
    if (tables.length === 1) openArchetype(tables[0]);
    else showTab('archetypes');
  };

  const renderBox = (box: StorageBox) => {
    const { tables, capacity, entities } = box;
    const { count, marks } = markBox(box, room, isSparse);
    const isLit = lit?.tables[0] === tables[0];
    const point = (e: SyntheticEvent<HTMLElement>) => {
      const isSparse = (e.target as Element).closest(`.${styles.sparse}`) !== null;
      setPointed({ box: e.currentTarget, layout, tables, isSparse });
    };
    return (
      <button
        aria-label={describeTables(world, tables)}
        className={styles.box}
        onClick={() => open(tables)}
        onMouseMove={point}
        onFocus={point}
        onBlur={() => setPointed(null)}
      >
        <span className={cx(styles.table, isLit && !lit.isSparse && styles.lit)}>
          <Bar used={entities.length} capacity={capacity} slices={tables.length} />
        </span>
        {count > 0 && (
          <span className={cx(styles.sparse, isLit && lit.isSparse && styles.lit)}>{marks}</span>
        )}
      </button>
    );
  };

  return (
    <div className={styles.strip} onMouseLeave={() => setPointed(null)}>
      <StorageBoxes strip={strip}>{renderBox}</StorageBoxes>
      {lit && (
        <Tooltip anchor={lit.box} now>
          {(lit.isSparse ? describeSparse : describeTables)(world, lit.tables)}
        </Tooltip>
      )}
    </div>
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

function SparseInfo() {
  return (
    <Info label="About sparse">
      <InfoText>
        A sparse trait is stored by entity, outside of the tables. It is cheap to add and remove, but
        slower to query.
      </InfoText>
      <InfoNote>Purple marks entities that have it.</InfoNote>
    </Info>
  );
}

/** Each sparse trait with a diagram of the storage that is marked where entities have it. */
function SparseList({ traits, strip }: { traits: Trait[]; strip: StorageBox[][] }) {
  const world = useAppWorld();
  const room = countRoom(strip.flat());

  return traits.map((trait) => {
    const isHolder = createSparseTest(world, [trait]);
    const marked = new Map(strip.flat().map((box) => [box, markBox(box, room, isHolder)]));
    const count = [...marked.values()].reduce((sum, { count }) => sum + count, 0);
    const links = getTraitType(trait) === 'rel' ? readLinkCount(world, trait) : 0;
    return (
      <Fragment key={trait.id}>
        <TraitRow
          trait={trait}
          bar={<StorageBoxes strip={strip}>{(box) => marked.get(box)!.marks}</StorageBoxes>}
        >
          {getTraitStorage(world, trait) === 'moved to sparse' && (
            <RowMeta title="Koota moved it out of the tables, since it churned">moved here</RowMeta>
          )}
          <RowCount title={withSize('Kept by entity id', readSparseSize(world, trait))}>
            {count}
          </RowCount>
        </TraitRow>
        {/* An entity can be linked to many others by one relation. */}
        {links > count && (
          <Row>
            <span className={styles.badge} />
            <RowKey>links</RowKey>
            <RowCount>{links}</RowCount>
          </Row>
        )}
      </Fragment>
    );
  });
}
