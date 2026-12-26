import { useLayoutEffect, useRef, useState } from 'react';
import styles from './value-input.module.css';

interface ValueInputProps {
  label: string;
  value: string;
  /** What shows until it is focused, for a value that has no room. */
  short?: string;
  /** Starts with the caret in it. */
  autoFocus?: boolean;
  onEdit: (text: string) => void;
}

/**
 * Follows the value until it is focused, and then holds all of it for editing. Enter and leaving
 * the input hand over what was typed, Escape does not.
 */
export function ValueInput({ label, value, short, autoFocus, onEdit }: ValueInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  /** What the draft started as. The value can change while it is being edited. */
  const start = useRef('');
  const isEditing = draft !== null;

  useLayoutEffect(() => {
    if (autoFocus) ref.current!.focus();
  }, [autoFocus]);

  useLayoutEffect(() => {
    if (isEditing) ref.current!.select();
  }, [isEditing]);

  const finish = () => {
    const isEdited = draft !== null && draft !== start.current;
    setDraft(null);
    if (isEdited) onEdit(draft);
  };

  return (
    <input
      ref={ref}
      type="text"
      aria-label={label}
      className={styles.input}
      value={draft ?? short ?? value}
      onMouseDown={(e) => {
        // The first click selects everything and would put the caret down right after.
        if (isEditing) return;
        e.preventDefault();
        e.currentTarget.focus();
      }}
      onFocus={() => setDraft((start.current = value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        if (e.key === 'Escape') {
          // Only leaves the input, and with nothing changed there is nothing to hand over.
          start.current = draft!;
          e.stopPropagation();
        }
        e.currentTarget.blur();
      }}
    />
  );
}
