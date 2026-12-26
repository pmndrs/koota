import type { CSSProperties, HTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { Button } from './button';
import { CutText } from './cut-text';
import { cx } from './cx';
import { formatCount } from './format-count';
import { Chevron } from './icons';
import styles from './row.module.css';

/** How far the rows below are set in. Null outside of any row. */
const Depth = createContext<number | null>(null);

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  /** How many levels to set the row in by, for a tree that comes as a flat list. */
  depth?: number;
  /** Lights the row up without the mouse on it. */
  active?: boolean;
  disabled?: boolean;
  /** Makes the row as tall as the `RowStack` in it. */
  tall?: boolean;
}

function clickOnKey(e: KeyboardEvent<HTMLDivElement>) {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== e.currentTarget) return;
  // Space would scroll, and either would be typed into an input that opens.
  e.preventDefault();
  e.currentTarget.click();
}

/**
 * One line of the panel. Every list, property and value is a row made of the parts below. In a tree
 * it has a line for each row it is under, straight down from the arrow of that row.
 */
export function Row({ depth = 0, active, disabled, tall, onClick, ...props }: RowProps) {
  const level = (useContext(Depth) ?? 0) + depth;
  const isClickable = onClick !== undefined && !disabled;

  return (
    <div
      {...(isClickable && { onClick, onKeyDown: clickOnKey, role: 'button', tabIndex: 0 })}
      {...props}
      className={cx(
        styles.row,
        depth > 0 && styles.tree,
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
  /** For a list of names, of which none stands out. */
  soft?: boolean;
  /** Goes on over several lines, below a count in front of it. Only in a `RowStack`. */
  wraps?: boolean;
  /** For something with nothing in it. */
  quiet?: boolean;
  /** Marks the name as what the row adds to the one above it. */
  added?: boolean;
}

export function RowName({ soft, wraps, quiet, added, ...props }: RowNameProps) {
  const className = cx(
    styles.name,
    soft && styles.soft,
    wraps && styles.wraps,
    quiet && styles.quiet,
    added && styles.added
  );
  return <CutText {...props} className={className} />;
}

interface RowIconProps extends PartProps {
  /** As wide as the badge of a trait, so the names line up in a list with both. */
  wide?: boolean;
}

/**
 * The first column of a row: its arrow if it opens, else its glyph. Left empty it keeps names in
 * line. It is grey for everything that is not an entity.
 */
export function RowIcon({ wide, ...props }: RowIconProps) {
  return <span {...props} className={cx(styles.icon, wide && styles.wide)} />;
}

interface RowToggleProps {
  open: boolean;
  /** For a row that stands for an entity. */
  accent?: boolean;
  onClick: () => void;
}

/** The arrow of a row that leads to a page itself, for the rows below it in a tree. */
export function RowToggle({ open, accent, onClick }: RowToggleProps) {
  return (
    <RowIcon>
      <Button
        icon
        aria-label={open ? 'Collapse' : 'Expand'}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        <Chevron accent={accent} open={open} />
      </Button>
    </RowIcon>
  );
}

interface RowMetaProps extends PartProps {
  /** Is cut before the name in front of it, for a detail that can be long. */
  yields?: boolean;
}

/** A quiet detail after a name, such as a generation, a key or a state. */
export function RowMeta({ yields, children, ...props }: RowMetaProps) {
  return (
    <CutText {...props} className={cx(styles.meta, yields && styles.yields)}>
      {typeof children === 'number' ? formatCount(children) : children}
    </CutText>
  );
}

/** The label of a value. */
export function RowKey(props: PartProps) {
  return <CutText {...props} className={styles.key} />;
}

interface RowValueProps extends PartProps {
  /** What the value is, such as the glyph of an entity. */
  icon?: ReactNode;
}

/** A value at the right edge. */
export function RowValue({ icon, ...props }: RowValueProps) {
  return (
    <span className={styles.end}>
      {icon}
      <CutText {...props} className={styles.value} />
    </span>
  );
}

interface RowStackProps extends PartProps {
  bar?: ReactNode;
  /** How long the bar is, from 0 to 1. */
  length?: number;
  /** What the bar tells. */
  title?: string;
}

/** The text of a row with a bar below it. */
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
export function RowCount({ children, ...props }: PartProps) {
  return (
    <span {...props} className={styles.count}>
      {typeof children === 'number' ? formatCount(children) : children}
    </span>
  );
}

/** Controls at the right edge that appear when the row is hovered. Their clicks stay with them. */
export function RowActions(props: PartProps) {
  return <span {...props} className={styles.actions} onClick={(e) => e.stopPropagation()} />;
}

/** The rows inside a row. They keep to its columns, and only what is inside of those is set in. */
export function RowChildren({ children }: { children: ReactNode }) {
  const depth = useContext(Depth);
  if (depth !== null) return <Depth.Provider value={depth + 1}>{children}</Depth.Provider>;
  return (
    <div className={styles.inside}>
      <Depth.Provider value={0}>{children}</Depth.Provider>
    </div>
  );
}

/** Sets the rows below it apart, for ones that do something else. */
export function RowDivider() {
  return <div className={styles.divider} />;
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
