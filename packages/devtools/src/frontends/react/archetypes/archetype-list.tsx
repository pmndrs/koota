import type { Trait } from '@koota/core';
import { useActions } from '@koota/react';
import {
  type ArchetypeGroup,
  type ArchetypeNode,
  nestArchetypes,
  pickArchetypeGroups,
  readArchetypeGroups,
} from '../../../archetypes/archetype-groups';
import { type Archetype, getArchetypeTraits } from '../../../archetypes/archetypes';
import { createSparseTest } from '../../../entities/membership';
import { readTableSize } from '../../../storage/memory';
import { findHolders } from '../../../storage/storage';
import { getTraitName } from '../../../traits/trait-info';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { Bar, Marks } from '../ui/bar';
import { Branch } from '../ui/branch';
import { Chip } from '../ui/chip';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { Chevron, UnfoldIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowKey, RowName, RowStack } from '../ui/row';
import { useKeptState } from '../ui/use-kept-state';
import { VirtualList } from '../ui/virtual-list';

type Item =
  | { type: 'archetype'; node: ArchetypeNode; place: Place | null }
  /** Shows more rows among those above it. */
  | { type: 'toggle'; id: string; label: string; count: number; isOpen: boolean }
  /** Opens to the rows below it. */
  | { type: 'fold'; id: string; label: string; count: number; isOpen: boolean }
  | { type: 'gap'; id: string };

/** Where a row hangs in the tree above it. See `Branch`. The first of a path has none. */
interface Place {
  levels: boolean[];
  isNext: boolean;
}

/** An archetype and all below it side by side, each with everything it adds. */
function flatten({ children, ...node }: ArchetypeNode): ArchetypeNode[] {
  const below = children.map((child) => ({ ...child, names: [...node.names, ...child.names] }));
  return [{ ...node, children: [] }, ...below.flatMap(flatten)];
}

/** The rows of a tree. A path goes straight down and steps to the side only where it parts. */
function listPaths(paths: ArchetypeNode[]): Item[] {
  const items: Item[] = [];
  const list = (nodes: ArchetypeNode[], levels: boolean[]) => {
    const isNext = nodes.length === 1;
    // A fourth step would leave no room for the names.
    const rows = !isNext && levels.length === 2 ? nodes.flatMap(flatten) : nodes;
    rows.forEach((node, i) => {
      const place = { levels: isNext ? levels : [...levels, i < rows.length - 1], isNext };
      items.push({ type: 'archetype', node, place });
      list(node.children, place.levels);
    });
  };
  for (const node of paths) {
    items.push({ type: 'archetype', node, place: null });
    list(node.children, []);
  }
  return items;
}

interface ArchetypeListProps {
  archetypes: Archetype[];
  /** A sparse trait to show the entities of, in place of how full the tables are. */
  sparse?: Trait;
}

/**
 * Archetypes by the kind of entity they hold, each with how full its table is and how large next
 * to the others. The first of a path lists its traits and every step down names those it adds.
 * Tables that nothing is in are folded away below the others of their kind.
 */
export function ArchetypeList({ archetypes, sparse }: ArchetypeListProps) {
  const { openArchetype } = useActions(navigationActions);
  const world = useAppWorld();
  const { stored, unused } = readArchetypeGroups(world);
  const [open, setOpen] = useKeptState<ReadonlySet<string>>('archetypes', new Set());
  const largest = Math.max(...archetypes.map(({ capacity }) => capacity));

  // Some entities change archetype all the time, so one that was in use keeps its row.
  const [seen] = useKeptState('seen', () => new WeakSet<Archetype>());
  for (const archetype of archetypes) if (archetype.entities.length > 0) seen.add(archetype);

  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };

  const listGroup = (group: ArchetypeGroup, isShown: (archetype: Archetype) => boolean): Item[] => {
    const empty = group.archetypes.filter((archetype) => !isShown(archetype)).length;
    const [emptyId, smallId] = [`empty:${group.id}`, `small:${group.id}`];
    const shown = open.has(emptyId) ? group.archetypes : group.archetypes.filter(isShown);
    // A kind that is split over many starts with the largest of them.
    const small = shown.length > 10 ? shown.length - 8 : 0;
    const listed = open.has(smallId) ? shown : shown.slice(0, shown.length - small);

    const listToggle = (id: string, label: string, count: number): Item[] =>
      count > 0 ? [{ type: 'toggle', id, label, count, isOpen: open.has(id) }] : [];
    return [
      ...listPaths(nestArchetypes({ ...group, archetypes: listed })),
      ...listToggle(smallId, 'smaller', small),
      ...listToggle(emptyId, 'empty', empty),
      { type: 'gap', id: `gap:${group.id}` },
    ];
  };

  const listRest = (id: string, label: string, groups: ArchetypeGroup[]): Item[] => {
    if (groups.length === 0) return [];
    const isOpen = open.has(id);
    const count = groups.flatMap(({ archetypes }) => archetypes).length;
    const fold: Item = { type: 'fold', id, label, count, isOpen };
    return isOpen ? [fold, ...groups.flatMap((group) => listGroup(group, () => true))] : [fold];
  };

  const groups = pickArchetypeGroups(stored, archetypes);
  const inUse = groups.filter((group) => group.archetypes.some((a) => seen.has(a)));
  const empty = groups.filter((group) => !inUse.includes(group));
  const never = pickArchetypeGroups(unused, archetypes);

  const isHolder = sparse && createSparseTest(world, [sparse]);
  const renderTable = ({ archetype, names, children }: ArchetypeNode, place: Place | null) => {
    const { entities, capacity } = archetype;
    const length = capacity / largest;
    const used = entities.length / capacity;
    const holders = isHolder && findHolders(entities, isHolder, length * used);
    const count = holders ? holders.count : entities.length;
    const [first = 'No table traits', ...others] = names;

    const rows = formatAmount(entities.length, 'row');
    const spare = formatAmount(capacity - entities.length, 'spare row');
    const room = capacity > 0 ? withSize(spare, readTableSize(archetype)) : undefined;
    const title = holders ? `${formatCount(count)} of ${rows}` : room;
    const bar = holders ? (
      <Marks shares={holders.shares} length={used} />
    ) : (
      <Bar used={entities.length} capacity={capacity} />
    );
    return (
      <Row
        tall
        title={getArchetypeTraits(archetype).map(getTraitName).join(', ')}
        onClick={() => openArchetype(archetype)}
      >
        <Branch
          levels={place?.levels ?? []}
          isNext={place?.isNext}
          hasChildren={children.length > 0}
          isFilled={count > 0}
          isSparse={sparse !== undefined}
        />
        <RowStack bar={capacity > 0 && bar} length={length} title={title}>
          <RowName quiet={count === 0} added={place !== null}>
            <RowCount title={title}>{count}</RowCount>
            {place ? names.join(', ') : first}
            {!place && others.length > 0 && <RowKey>, {others.join(', ')}</RowKey>}
          </RowName>
        </RowStack>
      </Row>
    );
  };

  const renderRow = (item: Item) => {
    if (item.type === 'gap') return <div style={{ height: 6 }} />;
    if (item.type === 'archetype') return renderTable(item.node, item.place);
    const { type, id, label, count, isOpen } = item;
    return (
      <Row aria-expanded={isOpen} onClick={() => toggle(id)}>
        <RowIcon>
          {type === 'fold' ? <Chevron nested open={isOpen} /> : <UnfoldIcon open={isOpen} />}
        </RowIcon>
        <RowKey>
          {type === 'toggle' && (isOpen ? 'hide ' : 'show ')}
          {label}
        </RowKey>
        <Chip>{count}</Chip>
      </Row>
    );
  };

  return (
    <VirtualList
      isUneven
      items={[
        ...inUse.flatMap((group) => listGroup(group, (archetype) => seen.has(archetype))),
        ...listRest('empty', 'more empty', empty),
        ...listRest('unused', 'never used', never),
      ]}
      keyOf={(item) => (item.type === 'archetype' ? item.node.archetype.id : item.id)}
      renderRow={renderRow}
      emptyMessage="No archetypes"
    />
  );
}
