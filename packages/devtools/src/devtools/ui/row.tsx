import type { HTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { cx } from './cx';
import styles from './row.module.css';

interface RowProps extends HTMLAttributes<HTMLDivElement> {
  /** How many levels the row is indented in a tree. */
  depth?: number;
  /** Lights the row up without the mouse on it. */
  active?: boolean;
  /** Skips the hover background, for rows that hold their own controls. */
  flat?: boolean;
  disabled?: boolean;
}

function clickOnEnter(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key === 'Enter' && e.target === e.currentTarget) e.currentTarget.click();
}

/** One line of the panel. Every list, property and value is a row made of the parts below. */
export function Row({ depth = 0, active, flat, disabled, onClick, ...props }: RowProps) {
  const isClickable = onClick !== undefined && !disabled;

  return (
    <div
      {...props}
      {...(isClickable && { onClick, onKeyDown: clickOnEnter, role: 'button', tabIndex: 0 })}
      className={cx(
        styles.row,
        isClickable && styles.clickable,
        active && styles.active,
        flat && styles.flat,
        disabled && styles.disabled
      )}
      style={depth > 0 ? { paddingLeft: 8 + depth * 12 } : undefined}
    />
  );
}

interface PartProps {
  children: ReactNode;
  title?: string;
}

export function RowName(props: PartProps) {
  return <span {...props} className={styles.name} />;
}

/** The glyph before a name, grey for everything that is not an entity. */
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

/** One of two figures at the right edge that line up from row to row. */
export function RowCell(props: PartProps) {
  return <span {...props} className={styles.cell} />;
}

/** How many of something there are, at the right edge. */
export function RowCount(props: PartProps) {
  return <span {...props} className={styles.count} />;
}

/** Controls at the right edge that appear when the row is hovered. Their clicks stay with them. */
export function RowActions(props: PartProps) {
  return <span {...props} className={styles.actions} onClick={(e) => e.stopPropagation()} />;
}

/** What a row opens to, set in along a guide line. */
export function RowChildren(props: PartProps) {
  return <div {...props} className={styles.children} />;
}

/** Says that there is nothing to list, where the first row would be. */
export function Empty(props: PartProps) {
  return (
    <Row>
      <RowKey {...props} />
    </Row>
  );
}
