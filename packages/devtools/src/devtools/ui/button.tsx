import type { HTMLAttributes } from 'react';
import styles from './button.module.css';
import { cx } from './cx';

interface ButtonProps extends HTMLAttributes<HTMLElement> {
  active?: boolean;
  danger?: boolean;
  /** Names a button that is only an icon, once the mouse rests on it. Needs `useTooltips` around it. */
  tooltip?: string;
  /** The keys that do the same, shown after the tooltip. */
  hotkey?: string;
  /** Makes the button square, for a single glyph. */
  icon?: boolean;
  /** Makes the button a link. */
  href?: string;
}

/** The one quiet control. Tabs, toggles, filters and actions all use it. */
export function Button({ active, danger, tooltip, hotkey, icon, href, ...props }: ButtonProps) {
  const className = cx(
    styles.button,
    active && styles.active,
    danger && styles.danger,
    tooltip && styles.tooltip,
    icon && styles.icon
  );

  if (tooltip) props['aria-label'] = tooltip;
  if (href) return <a {...props} href={href} className={className} />;
  return <button {...props} data-hotkey={hotkey} className={className} />;
}
