import styles from './button.module.css';
import { cx } from './cx';
import { h, type Props } from './element';
import { type Child, get, type Live } from './view';

export interface ButtonProps extends Omit<Props, 'class'> {
  active?: Live<boolean>;
  danger?: boolean;
  /** Names a button that is only an icon, once the mouse rests on it. */
  tooltip?: Live<string>;
  /** The keys that do the same, shown after the tooltip. */
  hotkey?: Live<string | undefined>;
  /** Makes the button square, for a single glyph. */
  icon?: boolean;
}

/** The one quiet control. Tabs, toggles and actions all use it. */
export function Button(
  { active, danger, tooltip, hotkey, icon, ...props }: ButtonProps,
  ...children: Child[]
): HTMLButtonElement {
  return h(
    'button',
    {
      ...props,
      ...(tooltip && {
        'aria-label': tooltip,
        'data-tooltip': () => [get(tooltip), get(hotkey)].filter(Boolean).join(' '),
      }),
      class: cx(styles.button, {
        [styles.active]: active,
        [styles.danger]: danger,
        [styles.icon]: icon,
      }),
    },
    ...children
  );
}
