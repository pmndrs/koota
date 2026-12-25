import type { MouseEvent, ReactNode } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ValuePath } from '../../../entities/edits';
import { CutText, useWholeText } from '../ui/cut-text';
import { cx } from '../ui/cx';
import { Fold } from '../ui/fold';
import { Row, RowIcon } from '../ui/row';
import styles from './fields.module.css';
import { getChildEntries, previewValue, roundNumber } from './value-preview';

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

/** Fields, which are closer together than rows that lead somewhere. */
export function FieldList({ children }: { children: ReactNode }) {
  return <div className={styles.fields}>{children}</div>;
}

interface FieldTextProps {
  name: string;
  children: string;
}

/** The parts of a field that is only text. */
export function FieldText({ name, children }: FieldTextProps) {
  return (
    <>
      <CutText className={styles.name}>{name}</CutText>
      <CutText className={styles.preview}>{children}</CutText>
    </>
  );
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

/**
 * One named value. What can be edited has the color of its type and is edited in place. Everything
 * else is grey, and opens if there is something in it.
 */
export function Field(props: FieldProps) {
  const { name, data, path = [], onEdit, editable, inline, defaultOpen } = props;
  const entries = getChildEntries(data);
  const isNumbers = entries.length > 0 && entries.every(([, n]) => typeof n === 'number');

  if (inline && isNumbers && entries.length <= 4) {
    const parts = entries.map(([key, value]) => ({
      label: `${name} ${key}`,
      path: [...path, key],
      value: value as number,
    }));
    return <EditableField name={name} parts={parts} onEdit={onEdit} />;
  }
  if (editable && isPrimitive(data)) {
    return <EditableField name={name} parts={[{ label: name, path, value: data }]} onEdit={onEdit} />;
  }
  return (
    <Fold
      canOpen={entries.length > 0}
      defaultOpen={defaultOpen}
      row={<FieldText name={name}>{previewValue(data)}</FieldText>}
    >
      <Fields data={data} path={path} onEdit={onEdit} />
    </Fold>
  );
}

interface EditableFieldProps {
  name: string;
  /** The numbers of a tuple, or else the one value there is. */
  parts: { label: string; path: ValuePath; value: Primitive }[];
  onEdit: (path: ValuePath, value: Primitive) => void;
}

/** A click anywhere on the row turns its values into inputs in place. A boolean only flips. */
function EditableField({ name, parts, onEdit }: EditableFieldProps) {
  /** The part that was clicked, while the row is being edited. */
  const [edited, setEdited] = useState<number | null>(null);
  const [{ path, value }] = parts;
  const isBoolean = typeof value === 'boolean';
  const size = parts.length > 3 ? 5 : parts.length > 1 ? 6 : 12;

  const start = (e: MouseEvent<HTMLElement>) => {
    if (isBoolean) return onEdit(path, !value);
    const part = (e.target as HTMLElement).closest<HTMLElement>('[data-part]');
    setEdited(Number(part?.dataset.part ?? 0));
  };

  return (
    <Row
      onClick={edited === null ? start : undefined}
      {...(isBoolean && { role: 'checkbox', 'aria-checked': value, 'aria-label': name })}
    >
      <RowIcon />
      <CutText className={styles.name}>{name}</CutText>
      {edited === null ? (
        <span className={styles.values}>
          {parts.map(({ label, value }, index) => (
            <Value key={label} part={index} value={value} size={size} />
          ))}
        </span>
      ) : (
        <span
          className={styles.values}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setEdited(null);
          }}
        >
          {parts.map(({ label, path, value }, index) => (
            <ValueInput
              key={label}
              label={label}
              value={value as number | string}
              size={size}
              isFirst={index === edited}
              onEdit={(next) => onEdit(path, next)}
            />
          ))}
        </span>
      )}
    </Row>
  );
}

interface ValueProps {
  part: number;
  value: Primitive;
  /** How many characters of a number there is room for. */
  size: number;
}

function Value({ part, value, size }: ValueProps) {
  const text = typeof value === 'number' ? fitNumber(value, size) : String(value);
  const [hover, tooltip] = useWholeText(String(value), text !== String(value));
  return (
    <>
      <span {...hover} data-part={part} className={cx(styles.value, styles[typeof value])}>
        {typeof value === 'string' ? `"${text}"` : text}
      </span>
      {tooltip}
    </>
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
  size: number;
  /** Whether it is the one to start in. */
  isFirst: boolean;
  onEdit: (value: number | string) => void;
}

/**
 * Follows the value until it is focused, and then holds all of it for editing. Enter and leaving
 * the input hand over what was typed, Escape does not.
 */
function ValueInput({ label, value, size, isFirst, onEdit }: ValueInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  /** What the draft started as. The app can change the value while it is being edited. */
  const start = useRef('');
  const isEditing = draft !== null;

  useLayoutEffect(() => {
    if (isFirst) ref.current!.focus();
  }, [isFirst]);

  useLayoutEffect(() => {
    if (isEditing) ref.current!.select();
  }, [isEditing]);

  const finish = () => {
    const next = draft === null || draft === start.current ? undefined : parseAs(value, draft);
    setDraft(null);
    if (next !== undefined) onEdit(next);
  };

  return (
    <input
      ref={ref}
      type="text"
      aria-label={label}
      className={styles.input}
      value={draft ?? (typeof value === 'number' ? fitNumber(value, size) : value)}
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
          // Only leaves the input, and with nothing changed there is nothing to hand over.
          start.current = draft!;
          e.stopPropagation();
        }
        e.currentTarget.blur();
      }}
    />
  );
}
