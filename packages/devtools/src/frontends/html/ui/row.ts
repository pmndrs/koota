import { Button } from './button';
import { CutText } from './cut-text';
import { cx } from './cx';
import { h, type Props } from './element';
import { formatCount } from './format-count';
import { Chevron } from './icons';
import styles from './row.module.css';
import { type Child, createContext, get, type Live, map } from './view';

/** How far the rows below are set in. Null outside of any row. */
const Depth = createContext<number | null>(null);

export interface RowProps extends Omit<Props, 'class' | 'style'> {
  /** How many levels to set the row in by, for a tree that comes as a flat list. */
  depth?: number;
  /** Lights the row up without the mouse on it. */
  active?: Live<boolean>;
  disabled?: Live<boolean>;
  /** Lights up under the mouse like a row that leads to a page, to be read across. */
  lightsUp?: boolean;
  /** Makes the row as tall as the `RowStack` in it. */
  tall?: boolean;
}

function clickOnKey(e: KeyboardEvent & { currentTarget: HTMLElement }) {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== e.currentTarget) return;
  // Space would scroll, and either would be typed into an input that opens.
  e.preventDefault();
  e.currentTarget.click();
}

/**
 * One line of the panel. Every list, property and value is a row made of the parts below. In a tree
 * it has a line for each row it is under, straight down from the arrow of that row.
 */
export function Row(props: RowProps, ...children: Child[]): HTMLElement {
  const { depth = 0, active, disabled = false, lightsUp, tall, onclick, ...rest } = props;
  const isClickable = onclick ? map(disabled, (isDisabled) => !isDisabled) : false;

  return h(
    'div',
    {
      ...(onclick && {
        onclick: (e) => get(isClickable) && onclick(e),
        onkeydown: clickOnKey,
        role: map(isClickable, (isClickable) => (isClickable ? 'button' : undefined)),
        tabindex: map(isClickable, (isClickable) => (isClickable ? 0 : undefined)),
      }),
      ...rest,
      class: cx(styles.row, depth > 0 && styles.tree, tall && styles.tall, {
        [styles.clickable]: isClickable,
        [styles.active]: active,
        [styles.disabled]: disabled,
        [styles.lightsUp]: lightsUp,
      }),
      style: { '--level': (Depth.get() ?? 0) + depth },
    },
    ...children
  );
}

/** Shortens a number, and leaves a text as it is. */
function shorten(child: Child): Child {
  const format = (value: string | number) => (typeof value === 'number' ? formatCount(value) : value);
  if (typeof child === 'function') return () => format(child());
  return typeof child === 'number' ? format(child) : child;
}

interface PartProps {
  title?: Live<string | undefined>;
}

interface RowNameProps extends PartProps {
  /** For something with nothing in it. */
  quiet?: Live<boolean>;
}

export function RowName(name: Child, props: RowNameProps = {}): HTMLElement {
  const { quiet, title } = props;
  const names = cx(styles.name, { [styles.quiet]: quiet });
  return CutText(name, { class: names, title });
}

interface RowIconProps extends PartProps {
  /** As wide as the badge of a trait, so the names line up in a list with both. */
  wide?: boolean;
}

/**
 * The first column of a row: its arrow if it opens, else its glyph. Left empty it keeps names in
 * line. It is grey for everything that is not an entity.
 */
export function RowIcon(icon?: Child, { wide, title }: RowIconProps = {}): HTMLElement {
  return h('span', { class: cx(styles.icon, wide && styles.wide), title }, icon);
}

interface RowToggleProps {
  open: Live<boolean>;
  /** For a row that stands for an entity. */
  accent?: boolean;
  onclick: () => void;
}

/** The arrow of a row that leads to a page itself, for the rows below it in a tree. */
export function RowToggle({ open, accent, onclick }: RowToggleProps): HTMLElement {
  return RowIcon(
    Button(
      {
        icon: true,
        'aria-label': map(open, (isOpen) => (isOpen ? 'Collapse' : 'Expand')),
        onclick: (e) => {
          e.stopPropagation();
          onclick();
        },
      },
      Chevron({ accent, open })
    )
  );
}

interface RowMetaProps extends PartProps {
  /** Is cut before the name in front of it, for a detail that can be long. */
  yields?: boolean;
}

/** A quiet detail after a name, such as a generation, a key or a state. */
export function RowMeta(meta: Child, { yields, title }: RowMetaProps = {}): HTMLElement {
  return CutText(shorten(meta), { class: cx(styles.meta, yields && styles.yields), title });
}

/** The label of a value. */
export function RowKey(label: Child, { title }: PartProps = {}): HTMLElement {
  return CutText(label, { class: styles.key, title });
}

interface RowValueProps extends PartProps {
  /** What the value is, such as the glyph of an entity. */
  icon?: Child;
}

/** A value at the right edge. */
export function RowValue(value: Child, { icon, title }: RowValueProps = {}): HTMLElement {
  return h('span', { class: styles.end }, icon, CutText(value, { class: styles.value, title }));
}

/** The text of a row with a bar below it. */
export function RowStack({ bar }: { bar: Child }, ...children: Child[]): HTMLElement {
  return h(
    'span',
    { class: styles.stack },
    h('span', { class: styles.line }, ...children),
    h('span', { class: styles.bar }, bar)
  );
}

/** How many of something there are, at the right edge. */
export function RowCount(count: Child, { title }: PartProps = {}): HTMLElement {
  return h('span', { class: styles.count, title }, shorten(count));
}

interface RowMeterProps extends PartProps {
  bar: Child;
  /** How long the bar is next to those of the other rows, from 0 to 1. */
  length?: Live<number>;
  count: Live<number>;
  /** The most that any row of the list can count. They all leave room for it, so the bars line up. */
  most: Live<number>;
}

/** A count at the right edge with a small bar before it. */
export function RowMeter({ bar, length = 1, count, most, title }: RowMeterProps): HTMLElement {
  const width = map(length, (length) => `max(4px, ${100 * length}%)`);
  const digits = map(most, (most) => (most < 1000 ? String(most).length : 4));
  return h(
    'span',
    { class: styles.meter, style: { '--digits': digits }, title },
    h('span', {}, h('span', { style: { width } }, bar)),
    RowCount(count)
  );
}

/** Controls at the right edge that appear when the row is hovered. Their clicks stay with them. */
export function RowActions(...actions: Child[]): HTMLElement {
  return h('span', { class: styles.actions, onclick: (e) => e.stopPropagation() }, ...actions);
}

/** The rows inside a row. They keep to its columns, and only what is inside of those is set in. */
export function RowChildren(build: () => Child): Child {
  const depth = Depth.get();
  if (depth !== null) return Depth.give(depth + 1, build);
  return h('div', { class: styles.inside }, Depth.give(0, build));
}

/** Sets the rows below it apart, for ones that do something else. */
export function RowDivider(): HTMLElement {
  return h('div', { class: styles.divider });
}

/** Says that there is nothing to list, where the first row would be. */
export function Empty(message: Child): HTMLElement {
  return Row({}, RowIcon(), RowKey(message));
}
