import type { Trait } from '@koota/core';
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
import { ShowsArchetype } from '../../../navigation/traits';
import { useIsBesidePage, useNavigation, usePicked } from '../use-navigation';
import { useArchetypeRows } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Bar, Marks } from '../ui/bar';
import { Branch } from '../ui/branch';
import { Chip } from '../ui/chip';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { UnfoldIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowKey, RowName, RowStack } from '../ui/row';
import { useKeptState } from '../ui/use-kept-state';
import { VirtualList } from '../ui/virtual-list';
import { useSeenArchetypes } from './use-seen-archetypes';

type Item =
  | { type: 'archetype'; node: ArchetypeNode; place: Place | null }
  /** Shows more of the list. */
  | { type: 'toggle'; id: string; label: string; count: number }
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
  /** Shows all of the traits of each, over as many lines as they take. */
  whole?: boolean;
}

/**
 * Archetypes by the kind of entity they hold, each with how full its table is and how large next
 * to the others. The bars that show this are left out while a page is beside the list. The first of
 * a path lists its traits and every step down names those it adds. Those that nothing is in come
 * last, once they are asked for.
 */
export function ArchetypeList({ archetypes, sparse, whole }: ArchetypeListProps) {
  const { openArchetype } = useNavigation();
  const picked = usePicked(ShowsArchetype)?.archetype;
  const isPlain = useIsBesidePage();
  const world = useAppWorld();
  useArchetypeRows(archetypes);
  const { stored, unused } = readArchetypeGroups(world);
  const [open, setOpen] = useKeptState<ReadonlySet<string>>('archetypes', new Set());
  const largest = Math.max(1, ...archetypes.map(({ capacity }) => capacity));

  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };

  const listGroup = (group: ArchetypeGroup): Item[] => {
    const { archetypes } = group;
    const id = `smaller:${archetypes[0].id}`;
    // A kind that is split over many starts with the largest of them.
    const smaller = archetypes.length > 10 ? archetypes.length - 8 : 0;
    const isOpen = smaller === 0 || open.has(id);
    const listed = isOpen ? archetypes : archetypes.slice(0, 8);
    const paths = listPaths(nestArchetypes({ ...group, archetypes: listed }));
    if (smaller === 0) return paths;
    return [...paths, { type: 'toggle', id, label: 'smaller', count: smaller }];
  };

  const inUse = useSeenArchetypes(archetypes);
  const empty = archetypes.filter((archetype) => !inUse.includes(archetype));
  const items = pickArchetypeGroups(stored, inUse).flatMap(listGroup);
  if (empty.length > 0) {
    if (items.length > 0) items.push({ type: 'gap', id: 'gap' });
    items.push({ type: 'toggle', id: 'empty', label: 'empty', count: empty.length });
    if (open.has('empty')) {
      items.push(...pickArchetypeGroups([...stored, ...unused], empty).flatMap(listGroup));
    }
  }

  const isHolder = sparse && createSparseTest(world, [sparse]);
  const renderTable = ({ archetype, names, children }: ArchetypeNode, place: Place | null) => {
    const { entities, capacity } = archetype;
    const length = capacity / largest;
    const used = entities.length / capacity;
    const holders = isHolder && findHolders(entities, isHolder, length * used);
    const count = holders ? holders.count : entities.length;

    const rows = formatAmount(entities.length, 'row');
    const spare = formatAmount(capacity - entities.length, 'spare row');
    const room = capacity > 0 ? withSize(spare, readTableSize(archetype)) : undefined;
    const title = holders ? `${formatCount(count)} of ${rows}` : room;
    const bar = holders ? (
      <Marks shares={holders.shares} length={used} />
    ) : (
      <Bar used={entities.length} capacity={capacity} />
    );

    const total = <RowCount title={title}>{count}</RowCount>;
    return (
      <Row
        tall
        active={archetype === picked}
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
        <RowStack bar={!isPlain && capacity > 0 && bar} length={length} title={title}>
          <RowName soft wraps={whole} quiet={count === 0} added={place !== null}>
            {whole && total}
            {names.join(' ') || 'No table traits'}
          </RowName>
          {!whole && total}
        </RowStack>
      </Row>
    );
  };

  const renderRow = (item: Item) => {
    if (item.type === 'gap') return <div style={{ height: 6 }} />;
    if (item.type === 'archetype') return renderTable(item.node, item.place);
    const { id, label, count } = item;
    const isOpen = open.has(id);
    return (
      <Row aria-expanded={isOpen} onClick={() => toggle(id)}>
        <RowIcon>
          <UnfoldIcon open={isOpen} />
        </RowIcon>
        <RowKey>
          {isOpen ? 'hide ' : 'show '}
          {label}
        </RowKey>
        <Chip>{count}</Chip>
      </Row>
    );
  };

  return (
    <VirtualList
      isUneven
      items={items}
      keyOf={(item) => (item.type === 'archetype' ? item.node.archetype.id : item.id)}
      renderRow={renderRow}
      emptyMessage="No archetypes"
      activeKey={picked?.id}
    />
  );
}
