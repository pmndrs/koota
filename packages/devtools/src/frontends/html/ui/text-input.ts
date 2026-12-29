import { Button } from './button';
import { cx } from './cx';
import { h } from './element';
import { ClearIcon } from './icons';
import type { State } from './refresh';
import styles from './text-input.module.css';
import { bind, type Live, when } from './view';

interface TextInputProps {
  text: State<string>;
  placeholder?: Live<string | undefined>;
  /** Lights up the placeholder while it says what is going on. */
  active?: Live<boolean>;
}

/** A line of text that takes the room there is. Once something is in it, a cross empties it. */
export function TextInput({ text, placeholder, active }: TextInputProps): HTMLElement {
  const input = h('input', {
    type: 'text',
    class: cx(styles.input, { [styles.active]: active }),
    placeholder,
    oninput: () => text.set(input.value),
    // Without a text, Escape is for what the input is in.
    onkeydown: (e) => {
      if (e.key !== 'Escape' || text() === '') return;
      e.stopPropagation();
      clear();
    },
  });
  const clear = () => {
    text.set('');
    input.focus();
  };
  bind(text, (text) => {
    if (input.value !== text) input.value = text;
  });

  return h(
    'span',
    { class: styles.field },
    input,
    when(
      () => text() !== '',
      () => Button({ icon: true, tooltip: 'Clear', hotkey: 'Esc', onclick: clear }, ClearIcon())
    )
  );
}
