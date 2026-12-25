import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { getChildEntries, previewValue, roundNumber } from '../../model/value-preview';
import { CutText, useWholeText } from '../../ui/cut-text';
import { cx } from '../../ui/cx';
import { Fold } from '../../ui/fold';
import { CheckIcon } from '../../ui/icons';
import { RowKey } from '../../ui/row';
import styles from './fields.module.css';

export type ValuePath = string[];
type Primitive = number | string | boolean;

function isPrimitive(value: unknown): value is Primitive {
  return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean';
}

/** Own, writable data properties can be edited. Getters, frozen objects and the like cannot. */
function canEdit(parent: object, key: string): boolean {
  return Object.getOwnPropertyDescriptor(parent, key)?.writable === true;
}

/** Reads typed text as the type the value already has. Undefined when it does not fit. */
function parseAs(current: number | string, text: string): number | string | undefined {
  if (typeof current === 'string') return text;
  return text.trim() === '' || Number.isNaN(Number(text)) ? undefined : Number(text);
}

interface FieldsProps {
  data: unknown;
  /** Path from the root value to this one, used to address edits. */
  path?: ValuePath;
  onEdit: (path: ValuePath, value: unknown) => void;
  /** Whether what is under a key always has the same length, so it can go on the line. */
  isTuple?: (key: string) => boolean;
}

/** Everything inside a value, one row each. */
export function Fields({ data, path = [], onEdit, isTuple }: FieldsProps) {
  return getChildEntries(data).map(([key, child]) => (
    <Field
      key={key}
      name={key}
      data={child}
      path={[...path, key]}
      onEdit={onEdit}
      editable={canEdit(data as object, key)}
      inline={isTuple?.(key)}
    />
  ));
}

interface FieldProps extends Omit<FieldsProps, 'isTuple'> {
  name: string;
  editable?: boolean;
  /** Puts up to four numbers on the line of their name. */
  inline?: boolean;
  defaultOpen?: boolean;
}

/** One named value. What can be edited is in a box, and everything else is only text. */
export function Field(props: FieldProps) {
  const { name, data, path = [], onEdit, editable, inline, defaultOpen } = props;
  const entries = getChildEntries(data);
  const isInline = inline && entries.length <= 4 && entries.every(([, n]) => typeof n === 'number');
  // Four in one line would be too narrow to read.
  const columns = entries.length === 4 ? 2 : entries.length;

  return (
    <Fold
      canOpen={entries.length > 0 && !isInline}
      defaultOpen={defaultOpen}
      tall={isInline && columns < entries.length}
      row={
        <>
          <RowKey>{name}</RowKey>
          {isInline ? (
            <span
              className={cx(styles.value, styles.tuple)}
              style={{ '--columns': columns } as CSSProperties}
            >
              {entries.map(([key, value]) => (
                <ValueInput
                  key={key}
                  label={`${name} ${key}`}
                  value={value as number}
                  size={columns > 2 ? 5 : 8}
                  onEdit={(next) => onEdit([...path, key], next)}
                />
              ))}
            </span>
          ) : (
            <span className={styles.value}>
              {isPrimitive(data) && editable ? (
                <Editor name={name} value={data} onEdit={(next) => onEdit(path, next)} />
              ) : (
                <CutText className={cx(styles.text, !isPrimitive(data) && styles.quiet)}>
                  {previewValue(data)}
                </CutText>
              )}
            </span>
          )}
        </>
      }
    >
      <Fields data={data} path={path} onEdit={onEdit} />
    </Fold>
  );
}

interface EditorProps {
  name: string;
  value: Primitive;
  onEdit: (value: Primitive) => void;
}

function Editor({ name, value, onEdit }: EditorProps) {
  if (typeof value !== 'boolean') return <ValueInput label={name} value={value} onEdit={onEdit} />;
  return (
    <button
      role="checkbox"
      aria-checked={value}
      aria-label={name}
      className={styles.check}
      onClick={() => onEdit(!value)}
    >
      {value && <CheckIcon size={9} />}
    </button>
  );
}

/** Leaves out decimals until a number fits. The digits before the point always stay. */
function fitNumber(value: number, size: number): string {
  let text = roundNumber(value, 6);
  for (let decimals = size - 2; text.length > size && decimals >= 0; decimals--) {
    text = String(Number(value.toFixed(decimals)));
  }
  return text;
}

interface ValueInputProps {
  label: string;
  value: number | string;
  /** How many characters of a number there is room for. */
  size?: number;
  onEdit: (value: number | string) => void;
}

/**
 * Follows the value until it is focused, and then holds all of it for editing. Enter and leaving
 * the box hand over what was typed, Escape does not.
 */
function ValueInput({ label, value, size = 12, onEdit }: ValueInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  /** What the draft started as. The app can change the value while it is being edited. */
  const start = useRef('');
  const isEditing = draft !== null;
  const text = typeof value === 'number' ? fitNumber(value, size) : value;
  const [hover, tooltip] = useWholeText(String(value), text !== String(value));

  useLayoutEffect(() => {
    if (isEditing) ref.current!.select();
  }, [isEditing]);

  const finish = () => {
    const next = draft === null || draft === start.current ? undefined : parseAs(value, draft);
    setDraft(null);
    if (next !== undefined) onEdit(next);
  };

  return (
    <>
      <input
        {...hover}
        ref={ref}
        type="text"
        aria-label={label}
        className={styles.input}
        value={draft ?? text}
        onMouseDown={(e) => {
          // The first click selects everything and would put the caret down right after.
          if (isEditing) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
        onFocus={() => setDraft((start.current = String(value)))}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          if (e.key === 'Escape') {
            // Only leaves the box, and with nothing changed there is nothing to hand over.
            start.current = draft!;
            e.stopPropagation();
          }
          e.currentTarget.blur();
        }}
      />
      {!isEditing && tooltip}
    </>
  );
}
