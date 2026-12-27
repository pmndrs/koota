import { membershipRevision } from '../../../changes/revision';
import type { Archetype } from '../../../archetypes/archetypes';
import { readRowSize } from '../../../storage/memory';
import { findHolders } from '../../../storage/storage';
import { followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { describeSparse } from '../traits/sparse';
import { TableBar, type TablePart } from '../ui/bar';
import { h } from '../ui/element';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { createState, derive } from '../ui/refresh';
import { Tooltip } from '../ui/tooltip';
import { type Child, when } from '../ui/view';

/**
 * How full the table of an archetype is, and which of its rows have sparse traits. Each part tells
 * what it is as soon as the mouse is on it.
 */
export function ArchetypeTable(archetype: Archetype): HTMLElement {
  const world = getAppWorld();
  const used = () => archetype.entities.length;
  const capacity = () => archetype.capacity;
  const getVersion = followVersion(world, membershipRevision);
  const holders = derive(
    () => [getVersion()],
    () => findHolders(world, archetype.entities, used() / capacity())
  );

  const pointed = createState<TablePart | null>(null);
  const point = (e: MouseEvent) => {
    const part = (e.target as Element).closest<HTMLElement>('[data-part]')?.dataset.part;
    pointed.set((part as TablePart | undefined) ?? null);
  };

  const describeRows = (text: string, rows: number) => {
    const { bytes, isEstimate } = readRowSize(archetype);
    return withSize(text, { bytes: bytes * rows, isEstimate });
  };
  const getUse = () => `${formatCount(used())} of ${formatAmount(capacity(), 'row')} in use`;
  /** Says what a part is. It can go away while the mouse is on it. */
  const describe = (part: TablePart | null): string => {
    const spare = capacity() - used();
    if (part === 'used' && used() > 0) return describeRows(getUse(), used());
    if (part === 'spare' && spare > 0) return describeRows(formatAmount(spare, 'spare row'), spare);
    return part === 'marks' && holders().count > 0 ? describeSparse(world, archetype.entities) : '';
  };
  const getLabel = () => describe(pointed());

  const table: HTMLElement = h(
    'div',
    {
      role: 'img',
      'aria-label': getUse,
      onmousemove: point,
      onmouseleave: () => pointed.set(null),
    },
    TableBar({
      used,
      capacity,
      shares: () => holders().shares,
      lit: () => (getLabel() ? [pointed()!] : []),
    }),
    when(
      () => getLabel() !== '',
      (): Child => Tooltip({ anchor: table }, getLabel)
    )
  );
  return table;
}
