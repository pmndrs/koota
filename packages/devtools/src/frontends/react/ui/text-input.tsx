import { cx } from './cx';
import styles from './text-input.module.css';

interface TextInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Lights up the placeholder while it says what is going on. */
  active?: boolean;
}

export function TextInput({ value, onChange, placeholder, active }: TextInputProps) {
  return (
    <input
      type="text"
      className={cx(styles.input, active && styles.active)}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
