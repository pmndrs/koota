import { h } from './element';
import { onShown } from './refresh';
import styles from './value-input.module.css';
import { bind, get, type Live } from './view';

interface ValueInputProps {
  label: string;
  value: Live<string>;
  /** What shows until it is focused, for a value that has no room. */
  short?: Live<string>;
  /** Starts with the caret in it. */
  autoFocus?: boolean;
  onEdit: (text: string) => void;
}

/**
 * Follows the value until it is focused, and then holds all of it for editing. Enter and leaving
 * the input hand over what was typed, Escape does not.
 */
export function ValueInput(props: ValueInputProps): HTMLInputElement {
  const { label, value, short = value, autoFocus, onEdit } = props;
  /** What it held when the editing started. The value can change meanwhile. */
  let start: string | null = null;

  const input = h('input', {
    type: 'text',
    'aria-label': label,
    class: styles.input,
    onmousedown: (e) => {
      // The first click selects everything and would put the caret down right after.
      if (start !== null) return;
      e.preventDefault();
      input.focus();
    },
    onfocus: () => {
      input.value = start = get(value);
      input.select();
    },
    onblur: () => {
      const [from, to] = [start, input.value];
      start = null;
      input.value = get(short);
      if (from !== null && to !== from) onEdit(to);
    },
    onkeydown: (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      if (e.key === 'Escape') {
        // Only leaves the input, and with nothing changed there is nothing to hand over.
        start = input.value;
        e.stopPropagation();
      }
      input.blur();
    },
  });
  bind(short, (text) => {
    if (start === null) input.value = text;
  });
  if (autoFocus) onShown(() => input.focus());

  return input;
}
