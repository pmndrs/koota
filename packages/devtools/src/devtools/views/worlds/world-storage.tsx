import type { Trait, World } from '@koota/core';
import { Fragment, type SyntheticEvent, useMemo, useState } from 'react';
import { getArchetypeName, readArchetypeGroups } from '../../model/archetype-groups';
import type { Archetype } from '../../model/archetypes';
import { readSparseCounts } from '../../model/membership';
import { readSparseSize, sumSizes } from '../../model/memory';
import { readLinkCount, readSparseHolders, readStorageStrip } from '../../model/storage';
import { getTraitName, getTraitType } from '../../model/trait-info';
import { useSend } from '../../state/use-nav';
import { useWorldStorage } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Bar, Marks } from '../../ui/bar';
import { countDigits, formatAmount, formatCount } from '../../ui/format-count';
import { formatSize, withSize } from '../../ui/format-size';
import { Fact, PageFacts, Section } from '../../ui/page';
import { Row, RowKey, RowUsage } from '../../ui/row';
import { Tooltip } from '../../ui/tooltip';
import { ArchetypeList } from '../archetypes/archetype-list';
import { TraitRow } from '../traits/trait-row';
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
  const [[trait, count], ...others] = readSparseCounts(
    world,
    tables.flatMap(({ entities }) => entities)
  );
  const more = others.length > 0 ? `, ${others.length} more` : '';
  return `${getTraitName(trait)} on ${formatCount(count)}${more}`;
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
 * How the world stores its entities: in short, as a diagram of the tables, and then the tables and
 * the sparse traits one by one.
 */
export function WorldStorage() {
  const world = useWorld();
  const { tables, sparse, tableSize, sparseSize } = useWorldStorage(world);
  const empty = tables.filter(({ entities }) => entities.length === 0);
  const size = sumSizes([tableSize, sparseSize]);
  // The same in both lists, so their bars line up. All entities can have the same sparse trait.
  const rows = tables.reduce((sum, { entities }) => sum + entities.length, 0);
  const digits = countDigits(Math.max(tables[0]?.capacity ?? 0, sparse.length > 0 ? rows : 0));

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
          <StorageStrip tables={tables} />
        </Fact>
      </PageFacts>
      <Section label="Tables" meta={formatCount(tables.length)} defaultOpen={false}>
        <ArchetypeList archetypes={tables} digits={digits} />
      </Section>
      {sparse.length > 0 && (
        <Section label="Sparse" meta={formatCount(sparse.length)} defaultOpen={false}>
          <SparseList traits={sparse} digits={digits} />
        </Section>
      )}
    </>
  );
}

/**
 * A box for each table, as wide as its room and next to the other tables of its kind. The line
 * below a box runs over the same rows and is marked where the entity also has a sparse trait.
 */
function StorageStrip({ tables }: { tables: Archetype[] }) {
  const world = useWorld();
  const send = useSend();
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const strip = useMemo(() => readStorageStrip(world, tables), [world, tables]);
  const layout = strip
    .flat()
    .map(({ tables, capacity }) => `${tables[0].id}:${capacity}`)
    .join();

  const open = (tables: Archetype[]) => {
    if (tables.length === 1) send({ type: 'open-archetype', archetype: tables[0] });
    else send({ type: 'show-tab', tab: 'archetypes' });
  };

  const renderBox = ({ tables, capacity, used, sparse }: (typeof strip)[number][number]) => {
    const point = (e: SyntheticEvent<HTMLElement>) => {
      const isSparse = (e.target as Element).closest(`.${styles.sparse}`) !== null;
      setPointed({ box: e.currentTarget, layout, tables, isSparse });
    };
    return (
      <button
        key={tables[0].id}
        aria-label={describeTables(world, tables)}
        className={styles.box}
        style={{ flexGrow: capacity }}
        onClick={() => open(tables)}
        onMouseMove={point}
        onFocus={point}
        onBlur={() => setPointed(null)}
      >
        <span className={styles.table}>
          <Bar used={used} capacity={capacity} slices={tables.length} />
        </span>
        {sparse.length > 0 && (
          <span className={styles.sparse}>
            <Marks shares={sparse} length={used / capacity} />
          </span>
        )}
      </button>
    );
  };

  return (
    <div className={styles.strip} data-tooltip="" onMouseLeave={() => setPointed(null)}>
      {strip.map((boxes) => (
        <div
          key={boxes[0].tables[0].id}
          className={styles.group}
          style={{ flexGrow: boxes.reduce((sum, { capacity }) => sum + capacity, 0) }}
        >
          {boxes.map(renderBox)}
        </div>
      ))}
      {pointed?.layout === layout && (
        <Tooltip anchor={pointed.box} now={pointed.box.matches(':focus-visible')}>
          {(pointed.isSparse ? describeSparse : describeTables)(world, pointed.tables)}
        </Tooltip>
      )}
    </div>
  );
}

function SparseList({ traits, digits }: { traits: Trait[]; digits: number }) {
  const world = useWorld();

  return traits.map((trait) => {
    const { count, shares } = readSparseHolders(world, trait);
    const links = getTraitType(trait) === 'rel' ? readLinkCount(world, trait) : 0;
    return (
      <Fragment key={trait.id}>
        <TraitRow trait={trait}>
          <RowUsage
            bar={<Marks shares={shares} />}
            digits={digits}
            title={withSize('Placed by entity id', readSparseSize(world, trait))}
          >
            {formatCount(count)}
          </RowUsage>
        </TraitRow>
        {/* An entity can be linked to many others by one relation. */}
        {links > count && (
          <Row>
            <span className={styles.badge} />
            <RowKey>links</RowKey>
            <RowUsage digits={digits}>{formatCount(links)}</RowUsage>
          </Row>
        )}
      </Fragment>
    );
  });
}
