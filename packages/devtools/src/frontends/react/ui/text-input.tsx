import { type KeyboardEvent, useRef } from 'react';
import { Button } from './button';
import { cx } from './cx';
import { ClearIcon } from './icons';
import styles from './text-input.module.css';

interface TextInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Lights up the placeholder while it says what is going on. */
  active?: boolean;
}

/** A line of text that takes the room there is. Once something is in it, a cross empties it. */
export function TextInput({ value, onChange, placeholder, active }: TextInputProps) {
  const ref = useRef<HTMLInputElement>(null);

  const clear = () => {
    onChange('');
    ref.current!.focus();
  };

  // Without a text, Escape is for what the input is in.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || value === '') return;
    e.stopPropagation();
    clear();
  };

  return (
    <span className={styles.field}>
      <input
        ref={ref}
        type="text"
        className={cx(styles.input, active && styles.active)}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {value !== '' && (
        <Button icon tooltip="Clear" hotkey="Esc" onClick={clear}>
          <ClearIcon />
        </Button>
      )}
    </span>
  );
}
