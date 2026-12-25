import type { CSSProperties, HTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { cx } from './cx';
import styles from './row.module.css';

/** How many rows the ones below are inside of. */
const Depth = createContext(0);

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  /** How many levels to set the row in by, for a tree that comes as a flat list. */
  depth?: number;
  /** Lights the row up without the mouse on it. */
  active?: boolean;
  disabled?: boolean;
  /** Lets the name take several lines. The rest of the row stays beside the first. */
  wrap?: boolean;
}

function clickOnEnter(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key === 'Enter' && e.target === e.currentTarget) e.currentTarget.click();
}

/**
 * One line of the panel. Every list, property and value is a row made of the parts below. A row
 * inside others has a line for each, straight down from its arrow.
 */
export function Row({ depth = 0, active, disabled, wrap, onClick, ...props }: RowProps) {
  const level = useContext(Depth) + depth;
  const isClickable = onClick !== undefined && !disabled;

  return (
    <div
      {...props}
      {...(isClickable && { onClick, onKeyDown: clickOnEnter, role: 'button', tabIndex: 0 })}
      className={cx(
        styles.row,
        isClickable && styles.clickable,
        active && styles.active,
        disabled && styles.disabled,
        wrap && styles.wrap
      )}
      style={{ '--level': level } as CSSProperties}
    />
  );
}

interface PartProps {
  children?: ReactNode;
  title?: string;
}

interface RowNameProps extends PartProps {
  /** For something with nothing in it. */
  quiet?: boolean;
  /** Marks the name as what the row adds to the one above it. */
  added?: boolean;
}

export function RowName({ quiet, added, ...props }: RowNameProps) {
  return (
    <span {...props} className={cx(styles.name, quiet && styles.quiet, added && styles.added)} />
  );
}

/**
 * The first column of a row: its arrow if it opens, else its glyph. Left empty it keeps names in
 * line. It is grey for everything that is not an entity.
 */
export function RowIcon(props: PartProps) {
  return <span {...props} className={styles.icon} />;
}

/** A quiet detail after a name, such as a generation, a key or a state. */
export function RowMeta(props: PartProps) {
  return <span {...props} className={styles.meta} />;
}

/** The label of a value. */
export function RowKey(props: PartProps) {
  return <span {...props} className={styles.key} />;
}

/** A value at the right edge. */
export function RowValue(props: PartProps) {
  return <span {...props} className={styles.value} />;
}

interface RowUsageProps extends PartProps {
  bar?: ReactNode;
  /** How long the bar is, from 0 to 1. */
  length?: number;
  /** How many characters the longest figure of the list has, so that all bars end in one line. */
  digits: number;
  /** For something with nothing in it. */
  quiet?: boolean;
}

/** How large something is and how much of it is used, as a bar with the figure right after it. */
export function RowUsage({ bar, length = 1, digits, quiet, children, title }: RowUsageProps) {
  return (
    <span className={cx(styles.usage, quiet && styles.quiet)} title={title}>
      <span className={styles.bar}>
        <span style={{ width: `max(4px, ${100 * length}%)` }}>{bar}</span>
      </span>
      <span style={{ width: `${digits}ch` }}>{children}</span>
    </span>
  );
}

/** How many of something there are, at the right edge. */
export function RowCount(props: PartProps) {
  return <span {...props} className={styles.count} />;
}

/** Controls at the right edge that appear when the row is hovered. Their clicks stay with them. */
export function RowActions(props: PartProps) {
  return <span {...props} className={styles.actions} onClick={(e) => e.stopPropagation()} />;
}

/** The rows inside a row, set in below it. */
export function RowChildren({ children }: { children: ReactNode }) {
  return <Depth.Provider value={useContext(Depth) + 1}>{children}</Depth.Provider>;
}

/** Says that there is nothing to list, where the first row would be. */
export function Empty(props: PartProps) {
  return (
    <Row>
      <RowIcon />
      <RowKey {...props} />
    </Row>
  );
}
