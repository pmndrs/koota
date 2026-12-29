import styles from './bar.module.css';
import { cx } from './cx';
import { h } from './element';
import { derive } from './refresh';
import { get, type Live, map, when } from './view';

/**
 * Cuts what fills a bar down to a part of it. A width would lay out the page again each time. The
 * steps are just large enough to be seen, so that nothing is drawn for less.
 */
const fill = (part: number) => `scaleX(${Math.round(200 * part) / 200})`;

interface BarProps {
  used: Live<number>;
  capacity: Live<number>;
  /** Cuts the bar into even slices, for several rooms that are too small to tell apart. */
  slices?: number;
  /** Gives it the color of sparse traits. */
  isSparse?: boolean;
}

/** How much of its room a piece of storage uses. It is as large as what it sits in. */
export function Bar({ used, capacity, slices = 1, isSparse }: BarProps): HTMLElement {
  return h(
    'span',
    {
      class: cx(styles.bar, slices > 1 && styles.sliced, isSparse && styles.sparse),
      style: { '--slices': slices },
    },
    h('span', {
      'data-part': 'used',
      class: styles.used,
      style: { transform: () => fill(get(used) / get(capacity)) },
    })
  );
}

/** Found on the elements of a `TableBar` as `data-part`. */
export type TablePart = 'used' | 'spare' | 'marks';

interface TableBarProps extends BarProps {
  /** Where along the rows in use an entity has something outside of the table. See `Marks`. */
  shares?: () => number[];
  /** The parts to light up. */
  lit: () => TablePart[];
}

/** How full a table is, over a thin line along the same rows with the marks. */
export function TableBar({ shares = () => [], lit, ...bar }: TableBarProps): HTMLElement {
  const isLit = (part: TablePart) => () => lit().includes(part);

  return h(
    'span',
    { class: styles.table },
    h(
      'span',
      {
        'data-part': 'spare',
        class: cx(styles.rows, {
          [styles.litColor]: isLit('used'),
          [styles.litRoom]: isLit('spare'),
        }),
      },
      Bar(bar)
    ),
    when(
      () => shares().some((share) => share > 0),
      () =>
        h(
          'span',
          {
            'data-part': 'marks',
            class: cx(styles.marks, {
              [styles.litColor]: isLit('marks'),
              [styles.litRoom]: isLit('marks'),
            }),
          },
          Marks(shares, () => get(bar.used) / get(bar.capacity))
        )
    )
  );
}

/** How close something is to its limit, from 0 to 1. It is grey, since no storage is taken. */
export function Level(value: Live<number>): HTMLElement {
  const transform = map(value, (value) => fill(Math.min(1, value)));
  return h('span', { class: styles.bar }, h('span', { class: styles.level, style: { transform } }));
}

/**
 * Draws the slices as one gradient, since a list can have hundreds. Those next to each other that
 * are as bright share a stop, which starts where the last one ends.
 */
function toGradient(shares: number[]): string {
  const strengths = shares.map((share) => (share > 0 ? 35 + 5 * Math.round(13 * share) : 0));
  const stops = strengths.flatMap((strength, slice) => {
    if (strength === strengths[slice + 1]) return [];
    const color = `color-mix(in srgb, currentColor ${strength}%, transparent)`;
    return `${strength > 0 ? color : 'transparent'} 0 ${(100 * (slice + 1)) / shares.length}%`;
  });
  return stops.length > 0 ? `linear-gradient(90deg, ${stops.join()})` : 'none';
}

/**
 * Where something is found along a range, which is cut into slices from start to end. A slice is
 * brighter the more of it is taken, and dark where there is nothing. The range can be shorter than
 * the bar, which it then starts.
 */
export function Marks(shares: Live<number[]>, length: Live<number> = 1): HTMLElement {
  const background = derive(() => [get(shares)], toGradient);
  const transform = map(length, fill);
  return h(
    'span',
    { class: styles.bar },
    h('span', { class: styles.slices, style: { transform, background } })
  );
}
