import styles from './bar.module.css';
import { cx } from './cx';
import { h } from './element';
import { derive } from './refresh';
import { get, type Live, map, when } from './view';

interface BarProps {
  used: Live<number>;
  capacity: Live<number>;
  /** Cuts the bar into even slices, for several rooms that are too small to tell apart. */
  slices?: number;
}

/** How much of its room a piece of storage uses. It is as large as what it sits in. */
export function Bar({ used, capacity, slices = 1 }: BarProps): HTMLElement {
  return h(
    'span',
    {
      class: cx(styles.bar, slices > 1 && styles.sliced),
      style: { '--slices': slices },
    },
    h('span', {
      'data-part': 'used',
      class: styles.used,
      style: { width: () => `${(100 * get(used)) / get(capacity)}%` },
    })
  );
}

/** Found on the elements of a `TableBar` as `data-part`. */
export type TablePart = 'used' | 'spare' | 'marks';

interface TableBarProps extends BarProps {
  /** Where along the rows in use an entity has something outside of the table. See `Marks`. */
  shares: () => number[];
  /** The parts to light up. */
  lit: () => TablePart[];
}

/** How full a table is, over a thin line along the same rows with the marks. */
export function TableBar({ shares, lit, ...bar }: TableBarProps): HTMLElement {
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
  const width = map(value, (value) => `${100 * Math.min(1, value)}%`);
  return h('span', { class: styles.bar }, h('span', { class: styles.level, style: { width } }));
}

/** One slice of the gradient. A list can have hundreds, too many for an element each. */
function toStop(share: number, slice: number, { length }: number[]) {
  const strength = share === 0 ? 0 : 35 + 65 * share;
  const color = `color-mix(in srgb, var(--sparse) ${strength}%, transparent)`;
  return `${color} ${(100 * slice) / length}% ${(100 * (slice + 1)) / length}%`;
}

/**
 * Where something is found along a range, which is cut into slices from start to end. A slice is
 * brighter the more of it is taken, and dark where there is nothing. The range can be shorter than
 * the bar, which it then starts.
 */
export function Marks(shares: Live<number[]>, length: Live<number> = 1): HTMLElement {
  const background = derive(
    () => [get(shares)],
    (shares) => `linear-gradient(90deg, ${shares.map(toStop).join()})`
  );
  const width = map(length, (length) => `${100 * length}%`);
  return h('span', { class: styles.bar }, h('span', { style: { width, background } }));
}
