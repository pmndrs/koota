import { type HTMLAttributes, type ReactNode, type SyntheticEvent, useState } from 'react';
import { cx } from './cx';
import styles from './cut-text.module.css';
import { Tooltip } from './tooltip';

/**
 * Shows all of a text while the mouse rests on an element that only has room for a part of it.
 * Returns the props of that element and what to render next to it.
 */
export function useWholeText(whole: ReactNode, isShortened = false) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const isCut = anchor !== null && (isShortened || anchor.scrollWidth > anchor.clientWidth);

  return [
    {
      'data-tooltip': isCut ? '' : undefined,
      // Keeps the browser from showing the title of what the text is in.
      title: isCut ? '' : undefined,
      onMouseEnter: (e: SyntheticEvent<HTMLElement>) => setAnchor(e.currentTarget),
      onMouseLeave: () => setAnchor(null),
    },
    isCut && <Tooltip anchor={anchor}>{whole}</Tooltip>,
  ] as const;
}

/** One line of text that ends where its room does. */
export function CutText({ className, children, ...props }: HTMLAttributes<HTMLSpanElement>) {
  const [hover, tooltip] = useWholeText(children);
  return (
    <span
      {...props}
      {...hover}
      title={hover.title ?? props.title}
      className={cx(styles.cut, className)}
    >
      {children}
      {tooltip}
    </span>
  );
}
