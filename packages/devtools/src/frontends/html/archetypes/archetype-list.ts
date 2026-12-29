import type { Trait } from '@koota/core';
import {
  type ArchetypeGroup,
  type ArchetypeNode,
  nestArchetypes,
  pickArchetypeGroups,
  readArchetypeGroups,
} from '../../../archetypes/archetype-groups';
import { type Archetype, getArchetypeTraits } from '../../../archetypes/archetypes';
import { ShowsArchetype } from '../../../navigation/traits';
import { readTableSize } from '../../../storage/memory';
import { findHolders } from '../../../storage/storage';
import { getTraitName } from '../../../traits/trait-info';
import { followRows } from '../app-data';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { Bar, Marks } from '../ui/bar';
import { Branch } from '../ui/branch';
import { Chip } from '../ui/chip';
import { cx } from '../ui/cx';
import { h } from '../ui/element';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { Chevron, UnfoldIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { observeSize } from '../ui/observe-size';
import { createState, derive, once, oncePerReading } from '../ui/refresh';
import { Row, RowCount, RowIcon, RowKey } from '../ui/row';
import { type Child, when } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
import styles from './archetype-list.module.css';
import { createExpandedTables } from './expanded-tables';
import { followSeenArchetypes } from './seen-archetypes';
import { listTreeRows, type Place } from './tree-rows';

type Item = TableItem | ToggleItem | { type: 'gap'; id: string };

interface TableItem {
  type: 'archetype';
  node: ArchetypeNode;
  place: Place | null;
}

/** Shows more of the list. */
interface ToggleItem {
  type: 'toggle';
  id: string;
  label: string;
  count: number;
}

/** The rows of the archetypes, those in use before those that nothing is in. */
function listItems(
  { stored, unused }: ReturnType<typeof readArchetypeGroups>,
  archetypes: Archetype[],
  inUse: Archetype[],
  open: ReadonlySet<string>
): Item[] {
  const listGroup = (group: ArchetypeGroup): Item[] => {
    const { archetypes } = group;
    const id = `smaller:${archetypes[0].id}`;
    // A kind that is split over many starts with the largest of them.
    const smaller = archetypes.length > 10 ? archetypes.length - 8 : 0;
    const isOpen = smaller === 0 || open.has(id);
    const listed = isOpen ? archetypes : archetypes.slice(0, 8);
    const rows = listTreeRows(nestArchetypes({ ...group, archetypes: listed }));
    const tables = rows.map((row): Item => ({ type: 'archetype', ...row }));
    if (smaller === 0) return tables;
    return [...tables, { type: 'toggle', id, label: 'smaller', count: smaller }];
  };

  const empty = archetypes.filter((archetype) => !inUse.includes(archetype));
  const items = pickArchetypeGroups(stored, inUse).flatMap(listGroup);
  if (empty.length > 0) {
    if (items.length > 0) items.push({ type: 'gap', id: 'gap' });
    items.push({ type: 'toggle', id: 'empty', label: 'empty', count: empty.length });
    if (open.has('empty')) {
      items.push(...pickArchetypeGroups([...stored, ...unused], empty).flatMap(listGroup));
    }
  }
  return items;
}

interface ArchetypeListProps {
  archetypes: () => Archetype[];
  /** A sparse trait to show the entities of, in place of how full the tables are. */
  sparse?: Trait;
}

/**
 * Archetypes by the kind of entity they hold, each with how full its table is and how large next
 * to the others. The first of a path lists its traits and every step down names those it adds.
 * Those that nothing is in come last, once they are asked for.
 */
export function ArchetypeList({ archetypes, sparse }: ArchetypeListProps): Child {
  const world = getAppWorld();
  const picked = followPicked(ShowsArchetype);
  const open = createKeptState<ReadonlySet<string>>('archetypes', new Set());
  const tables = createExpandedTables('list-traits');
  const getGroups = oncePerReading(() => readArchetypeGroups(world));
  const getInUse = followSeenArchetypes(archetypes);
  const getItems = derive(() => [getGroups(), archetypes(), getInUse(), open()], listItems);
  const getLargest = once(() => Math.max(1, ...archetypes().map(({ capacity }) => capacity)));

  const toggle = (id: string) => {
    const next = new Set(open());
    if (!next.delete(id)) next.add(id);
    open.set(next);
  };

  return VirtualList<Item>(
    {
      isUneven: true,
      items: getItems,
      keyOf: (item) => (item.type === 'archetype' ? item.node.archetype.id : item.id),
      emptyMessage: 'No archetypes',
      activeKey: () => picked()?.archetype.id,
    },
    (item, live) => {
      if (item.type === 'gap') return h('div', { style: { height: '6px' } });
      if (item.type === 'toggle') {
        const { id, label } = item;
        return ToggleRow({
          label,
          count: () => (live() as ToggleItem).count,
          open: () => open().has(id),
          onclick: () => toggle(id),
        });
      }
      // An item is another one once the archetype has another place among the others.
      return when(live as () => TableItem, (item) =>
        TableRow({ ...item, getLargest, sparse, tables })
      );
    }
  );
}

interface TableRowProps extends Pick<TableItem, 'node' | 'place'> {
  /** The most rows that any of the tables has room for. */
  getLargest: () => number;
  tables: ReturnType<typeof createExpandedTables>;
  sparse?: Trait;
}

function TableRow({ node, place, getLargest, sparse, tables }: TableRowProps): HTMLElement {
  const { archetype, names, children } = node;
  const { entities, capacity } = archetype;
  const { openArchetype } = getNavigation();
  const picked = followPicked(ShowsArchetype);
  const getHolders = sparse && followHolders(archetype, sparse, getLargest);

  const countRows = () => entities.length;
  const count = getHolders ? () => getHolders().count : countRows;
  const describe = () => {
    const rows = formatAmount(countRows(), 'row');
    if (getHolders) return `${formatCount(count())} of ${rows}`;
    if (capacity === 0) return undefined;
    const spare = formatAmount(capacity - countRows(), 'spare row');
    return withSize(spare, readTableSize(archetype));
  };
  const bar =
    capacity > 0 &&
    (getHolders
      ? Marks(
          () => getHolders().shares,
          () => countRows() / capacity
        )
      : Bar({ used: countRows, capacity }));

  const open = () => tables.expanded().has(archetype.id);
  const title = getArchetypeTraits(archetype).map(getTraitName).join(', ') || 'No table traits';

  return Row(
    {
      tall: true,
      active: () => archetype === picked()?.archetype,
      title,
      'aria-label': () => `${title}, ${formatAmount(count(), 'row')}`,
      onclick: () => openArchetype(archetype),
    },
    Branch({
      center: 16.5,
      levels: place?.levels ?? [],
      isNext: place?.isNext,
      hasChildren: children.length > 0,
      isFilled: () => count() > 0,
      isSparse: sparse !== undefined,
    }),
    h(
      'span',
      { class: styles.table },
      h(
        'span',
        {
          class: cx(styles.names, {
            [styles.added]: place !== null,
            [styles.quiet]: () => count() === 0,
          }),
        },
        TableNames(names, open, () => tables.toggle(archetype.id))
      ),
      bar &&
        h(
          'span',
          { class: styles.meter, title: describe },
          h('span', { style: { width: () => `max(4px, ${(100 * capacity) / getLargest()}%)` } }, bar)
        ),
      h('span', { class: styles.count }, RowCount(count, { title: describe }))
    )
  );
}

/** Keep both ends so names with a common prefix can still be told apart. */
function shortenName(name: string, room: number) {
  if (name.length <= room) return name;
  if (room < 3) return '…';
  const words = name.split(/(?=[A-Z])/);
  if (words.length > 2 && words[0].length + words.at(-1)!.length < room)
    return `${words[0]}…${words.at(-1)}`;
  const end = Math.floor((room - 1) / 2);
  return `${name.slice(0, room - end - 1)}…${name.slice(-end)}`;
}

/** Fill two lines with whole traits. Even in a narrow pane, show at least as many as a graph card. */
function previewCount(names: string[], room: number) {
  let left = room;
  let secondLine = false;
  let shown = 0;
  for (const [i, name] of names.entries()) {
    const length = Math.min(room, name.length);
    if (length > left) {
      if (secondLine) break;
      secondLine = true;
      left = room;
    }
    left -= length;
    if (i === names.length - 1) return names.length;
    // Leave room for the dots and the button after the last name.
    if (!secondLine || left >= 7) shown = i + 1;
    left--;
  }
  return Math.min(names.length, Math.max(3, shown));
}

/** Keep the chevron at the end of the preview and unfold the rest below it. */
function TableNames(names: string[], open: () => boolean, toggle: () => void) {
  const room = createState(30);
  const preview = derive(
    () => [room()],
    (room) => {
      const count = previewCount(names, room);
      const more = names.length - count;
      const traits = names.slice(0, count);
      const text = traits.map((name) => shortenName(name, room));
      const tooltip = text.some((name, i) => name !== traits[i]) ? traits.join(' ') : undefined;
      const last = more ? text.pop()! : '';
      return { more, last, tooltip, text: text.join(' ') || 'No table traits' };
    }
  );
  const action = () =>
    open() ? 'Show fewer traits' : `Show ${formatAmount(preview().more, 'more trait')}`;
  const control = () =>
    h(
      'span',
      { class: styles.control },
      h('span', { class: styles.dots, 'aria-hidden': true }, () => (open() ? '' : '...')),
      h(
        'button',
        {
          class: styles.more,
          type: 'button',
          'aria-expanded': open,
          'aria-label': action,
          'data-tooltip': action,
          onclick: (e) => {
            e.stopPropagation();
            toggle();
          },
        },
        Chevron({ open })
      )
    );
  const label = h(
    'span',
    { class: styles.label, 'data-tooltip': () => preview().tooltip },
    () => preview().text,
    when(
      () => preview().more > 0,
      () => [' ', h('span', { class: styles.end }, () => preview().last, control())]
    ),
    when(
      () => open() && preview().more > 0 && preview(),
      ({ more }) => [h('br', {}), names.slice(-more).join(' ')]
    )
  );
  observeSize([label], () => room.set(Math.max(1, Math.floor(label.clientWidth / 6.05))));
  return label;
}

/** The entities of an archetype that have a sparse trait, along a bar as long as its table. */
function followHolders(archetype: Archetype, trait: Trait, getLargest: () => number) {
  const world = getAppWorld();
  const getRows = followRows(world, () => [archetype], trait);
  return derive(
    () => [getLargest(), getRows()],
    (largest) => {
      const { entities } = archetype;
      return findHolders(world, entities, entities.length / largest, [trait]);
    }
  );
}

interface ToggleRowProps {
  label: string;
  count: () => number;
  open: () => boolean;
  onclick: () => void;
}

function ToggleRow({ label, count, open, onclick }: ToggleRowProps): HTMLElement {
  return Row(
    { 'aria-expanded': open, onclick },
    RowIcon(UnfoldIcon(open)),
    RowKey(() => `${open() ? 'hide' : 'show'} ${label}`),
    Chip(count)
  );
}
