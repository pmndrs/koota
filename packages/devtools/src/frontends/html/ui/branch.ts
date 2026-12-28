import styles from './branch.module.css';
import { cx } from './cx';
import { h, svg } from './element';
import { bind, type Live } from './view';

interface BranchProps {
  /** For each level the row is set in by, whether more rows follow on the line there. */
  levels: boolean[];
  /** Whether the row goes on straight down from the one above it, and not off to the side. */
  isNext?: boolean;
  hasChildren?: boolean;
  /** Whether there is something in what the row stands for. */
  isFilled: Live<boolean>;
  /** For a row that only joins those below it and stands for nothing itself. */
  isFaint?: boolean;
  /** Gives the dot the color of sparse traits. */
  isSparse?: boolean;
}

/**
 * The first column of a tree in which each row comes from the one it hangs under: a dot, joined to
 * the others by lines. The lines run to the end of the row, however tall it is.
 */
export function Branch(props: BranchProps): HTMLElement {
  const { levels, isNext, hasChildren, isFilled, isFaint, isSparse } = props;
  const x = levels.length * 16 + 6.5;
  const lines = levels.map((goesOn, level) => {
    const x = level * 16 + 6.5;
    if (isNext || level < levels.length - 1) return goesOn ? `M${x} 0V999` : '';
    return goesOn ? `M${x} 0V999M${x} 11.5h12.5` : `M${x} 0v8.5q0 3 3 3h9.5`;
  });
  if (isNext) lines.push(`M${x} 0V8`);
  if (hasChildren) lines.push(`M${x} 15V999`);

  const dot = svg('circle', { cx: x, cy: 11.5, r: 3.5 });
  const name = cx(isSparse && styles.sparse, isFaint && styles.faint, { [styles.filled]: isFilled });
  bind(name, (name) => dot.setAttribute('class', name));

  return h(
    'span',
    { class: styles.branch, style: { width: `${levels.length * 16 + 12}px` } },
    svg('svg', { width: '100%', height: '100%' }, svg('path', { d: lines.join('') }), dot)
  );
}
