import { h } from '../ui/element';
import { type Choice, OptionPicker } from '../ui/option-picker';
import { createState } from '../ui/refresh';
import { Row, RowName, RowValue } from '../ui/row';
import { Switch } from '../ui/switch';
import { ValueInput } from '../ui/value-input';
import { type Child, when } from '../ui/view';
import styles from './setting.module.css';

interface PickSettingProps<T> extends Choice<T> {
  /** What happens as long as nothing is picked. */
  unset: () => string;
}

/** A row with what is picked, which opens the options. */
export function PickSetting<T>({ unset, ...choice }: PickSettingProps<T>): Child {
  const { label, options, picked } = choice;
  const anchor = createState<Element | null>(null);

  return [
    Row(
      { onclick: (e) => anchor.set(anchor() ? null : e.currentTarget) },
      RowName(label),
      RowValue(() => options().find(({ value }) => value === picked())?.name ?? unset())
    ),
    when(anchor, (anchorElement) =>
      OptionPicker({ ...choice, anchor: anchorElement, onClose: () => anchor.set(null) })
    ),
  ];
}

interface PercentSettingProps {
  label: string;
  /** 1 is 100%. */
  value: () => number;
  min: number;
  max: number;
  onEdit: (value: number) => void;
}

/**
 * A row with a percentage, which a click anywhere on the row edits in place. It can be typed with or
 * without its sign. What is out of range is moved in.
 */
export function PercentSetting(props: PercentSettingProps): HTMLElement {
  const { label, value, min, max, onEdit } = props;
  const input = ValueInput({
    label,
    value: () => `${Math.round(value() * 100)}%`,
    onEdit: (text) => {
      const percent = Math.round(Number.parseFloat(text));
      if (!Number.isNaN(percent)) onEdit(Math.min(max, Math.max(min, percent / 100)));
    },
  });

  return Row(
    // The input is what the keyboard stops at.
    { role: undefined, tabindex: undefined, onclick: () => input.focus() },
    RowName(label),
    h('span', { class: styles.input }, input)
  );
}

interface SwitchSettingProps {
  label: string;
  /** An `Info` that explains it. */
  info?: Child;
  on: () => boolean;
  onSwitch: (on: boolean) => void;
}

/** A row that turns something on and off. */
export function SwitchSetting({ label, info, on, onSwitch }: SwitchSettingProps): HTMLElement {
  return Row(
    { role: 'switch', 'aria-checked': on, 'aria-label': label, onclick: () => onSwitch(!on()) },
    RowName(label),
    info,
    h('span', { class: styles.switch }, Switch(on))
  );
}
