import type { CSSProperties, HTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { CutText } from './cut-text';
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
  /** Makes the row as tall as the `RowStack` in it. */
  tall?: boolean;
}

function clickOnEnter(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key === 'Enter' && e.target === e.currentTarget) e.currentTarget.click();
}

/**
 * One line of the panel. Every list, property and value is a row made of the parts below. A row
 * inside others has a line for each, straight down from its arrow.
 */
export function Row({ depth = 0, active, disabled, tall, onClick, ...props }: RowProps) {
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
        tall && styles.tall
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
    <CutText {...props} className={cx(styles.name, quiet && styles.quiet, added && styles.added)} />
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
  return <CutText {...props} className={styles.meta} />;
}

/** The label of a value. */
export function RowKey(props: PartProps) {
  return <CutText {...props} className={styles.key} />;
}

/** A value at the right edge. */
export function RowValue(props: PartProps) {
  return <CutText {...props} className={styles.value} />;
}

interface RowStackProps extends PartProps {
  bar?: ReactNode;
  /** How long the bar is, from 0 to 1. */
  length?: number;
  /** What the bar tells. */
  title?: string;
}

/**
 * The text of a row with a bar below it. The text can take several lines, and all but the first
 * run below a count in front of it.
 */
export function RowStack({ bar, length = 1, title, children }: RowStackProps) {
  return (
    <span className={styles.stack}>
      <span className={styles.line}>{children}</span>
      {bar && (
        <span className={styles.bar} title={title}>
          <span style={{ width: `max(4px, ${100 * length}%)` }}>{bar}</span>
        </span>
      )}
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
