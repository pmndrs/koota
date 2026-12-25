import type { HTMLAttributes, SyntheticEvent } from 'react';
import { useState } from 'react';
import styles from './button.module.css';
import { cx } from './cx';
import { Tooltip } from './tooltip';

interface ButtonProps extends HTMLAttributes<HTMLElement> {
  active?: boolean;
  danger?: boolean;
  /** Names a button that is only an icon, once the mouse rests on it. */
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
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const className = cx(
    styles.button,
    active && styles.active,
    danger && styles.danger,
    icon && styles.icon
  );

  if (tooltip) {
    const show = (e: SyntheticEvent<HTMLElement>, isFocused: boolean) => {
      setAnchor(e.currentTarget);
      setIsFocused(isFocused);
    };
    const hide = () => setAnchor(null);
    Object.assign(props, {
      'aria-label': tooltip,
      'data-tooltip': '',
      // Keeps the browser from showing the title of what the button is in.
      title: '',
      onMouseEnter: (e: SyntheticEvent<HTMLElement>) => show(e, false),
      onMouseLeave: hide,
      onFocus: (e: SyntheticEvent<HTMLElement>) =>
        e.currentTarget.matches(':focus-visible') && show(e, true),
      onBlur: hide,
    });
  }

  return (
    <>
      {href ? (
        <a {...props} href={href} className={className} />
      ) : (
        <button {...props} className={className} />
      )}
      {/* What a button has opened says enough. */}
      {tooltip && anchor && !props['aria-expanded'] && (
        <Tooltip anchor={anchor} now={isFocused}>
          {tooltip} {hotkey}
        </Tooltip>
      )}
    </>
  );
}
