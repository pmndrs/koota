import type { Trait, World } from '@koota/core';
import { readArchetypeGroups, sortArchetypeTraits } from '../../../archetypes/archetype-groups';
import type { Archetype } from '../../../archetypes/archetypes';
import { membershipRevision } from '../../../changes/revision';
import { countEntities, getEntities, type StorageBox } from '../../../storage/storage';
import { getTraitName } from '../../../traits/trait-info';
import { followSparseShares, followStorageStrip, followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { getNavigation } from '../navigation';
import { describeSparse } from '../traits/sparse';
import { TableBar } from '../ui/bar';
import { h } from '../ui/element';
import { formatAmount, formatCount } from '../ui/format-count';
import { createState, derive, once } from '../ui/refresh';
import { Tooltip } from '../ui/tooltip';
import { type Child, each, when } from '../ui/view';
import styles from './storage-strip.module.css';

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

export function countRoom(boxes: StorageBox[]): number {
  return boxes.reduce((sum, { capacity }) => sum + capacity, 0);
}

/**
 * A box for each table, as wide as its room and next to the other tables of its kind. Every
 * diagram of the same boxes lines up with the others.
 */
export function StorageBoxes(
  strip: () => StorageBox[][],
  build: (box: () => StorageBox) => Child
): HTMLElement {
  return h(
    'span',
    { class: styles.boxes },
    each(
      strip,
      (boxes) => boxes[0].tables[0].id,
      (_, boxes) =>
        h(
          'span',
          { class: styles.group, style: { 'flex-grow': () => countRoom(boxes()) } },
          each(
            boxes,
            ({ tables }) => tables.map(({ id }) => id).join(),
            (_, box) => h('span', { style: { 'flex-grow': () => box().capacity } }, build(box))
          )
        )
    )
  );
}

/** How full every table is. */
export function StorageStrip(): HTMLElement {
  const strip = followStorageStrip(getAppWorld());
  const getRoom = once(() => countRoom(strip().flat()));
  return StorageBoxes(strip, (box) => TableBox(box, getRoom));
}

/**
 * How full a table is. The line below it runs over the same rows and is marked where the entity
 * also has a sparse trait. The room is the rows of all boxes together.
 */
function TableBox(box: () => StorageBox, getRoom: () => number): HTMLElement {
  const world = getAppWorld();
  const { openArchetype, showTab } = getNavigation();
  const { tables } = box();
  /** What the mouse is on: the table, or the sparse traits of the entities in it. */
  const pointed = createState<'table' | 'sparse' | null>(null);

  const getCapacity = () => box().capacity;
  const countRows = once(() => countEntities(tables));
  const shares = followSparseShares(world, box, getRoom);
  const getName = derive(
    () => [box()],
    () => nameTables(world, tables)
  );
  const describe = () => describeRows(countRows(), getCapacity());

  const point = ({ target }: Event) => {
    const isSparse = (target as Element).closest('[data-part=marks]') !== null;
    pointed.set(isSparse ? 'sparse' : 'table');
  };
  const leave = () => pointed.set(null);

  const button: HTMLElement = h(
    'button',
    {
      'aria-label': () => `${getName()}, ${describe()}`,
      class: styles.box,
      onclick: () => {
        if (tables.length === 1) openArchetype(tables[0]);
        else showTab('archetypes');
      },
      onmousemove: point,
      onmouseleave: leave,
      onfocus: point,
      onblur: leave,
    },
    TableBar({
      used: countRows,
      capacity: getCapacity,
      slices: tables.length,
      shares,
      lit: () => {
        if (pointed() === null) return [];
        return pointed() === 'sparse' ? ['marks'] : ['used', 'spare'];
      },
    }),
    when(pointed, (part) =>
      Tooltip(
        { anchor: button },
        when(
          () => part === 'sparse' && shares().some((share) => share > 0),
          () => SparseLabel(tables),
          () => [h('div', {}, getName), h('div', { class: styles.rows }, describe)]
        )
      )
    )
  );
  return button;
}

/** The sparse traits of the entities in some tables, in short. */
function SparseLabel(tables: Archetype[]): Child {
  const world = getAppWorld();
  const getVersion = followVersion(world, membershipRevision);
  return derive(
    () => [getVersion()],
    () => describeSparse(world, getEntities(tables))
  );
}
