import type { HTMLAttributes } from 'react';
import styles from './button.module.css';
import { cx } from './cx';

interface ButtonProps extends HTMLAttributes<HTMLElement> {
  active?: boolean;
  danger?: boolean;
  /** Makes the button square, for a single glyph. */
  icon?: boolean;
  /** Makes the button a link. */
  href?: string;
}

/** The one quiet control. Tabs, toggles, filters and actions all use it. */
export function Button({ active, danger, icon, href, ...props }: ButtonProps) {
  const className = cx(
    styles.button,
    active && styles.active,
    danger && styles.danger,
    icon && styles.icon
  );

  if (href) return <a {...props} href={href} className={className} />;
  return <button {...props} className={className} />;
}
