import { useLayoutEffect, useRef, useState } from 'react';
import { getChildEntries, previewValue } from '../../model/value-preview';
import { cx } from '../../ui/cx';
import { Chevron } from '../../ui/icons';
import { Row, RowKey, RowValue } from '../../ui/row';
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
function parseAs(current: Primitive, text: string): Primitive | undefined {
  const trimmed = text.trim().toLowerCase();
  if (typeof current === 'string') return text;
  if (typeof current === 'number') {
    return trimmed === '' || Number.isNaN(Number(trimmed)) ? undefined : Number(trimmed);
  }
  if (trimmed === 'true' || trimmed === '1') return true;
  if (trimmed === 'false' || trimmed === '0') return false;
  return undefined;
}

interface FieldsProps {
  data: unknown;
  depth?: number;
  /** Path from the root value to this one, used to address edits. */
  path?: ValuePath;
  onEdit: (path: ValuePath, value: unknown) => void;
}

/** Everything inside a value, one row each. */
export function Fields({ data, depth = 0, path = [], onEdit }: FieldsProps) {
  return getChildEntries(data).map(([key, child]) => (
    <Field
      key={key}
      name={key}
      data={child}
      depth={depth}
      path={[...path, key]}
      onEdit={onEdit}
      editable={canEdit(data as object, key)}
    />
  ));
}

interface FieldProps extends FieldsProps {
  name: string;
  editable?: boolean;
  defaultOpen?: boolean;
}

/** One named value. Clicking the row does the one thing it can do, open or edit. */
export function Field({
  name,
  data,
  depth = 0,
  path = [],
  onEdit,
  editable = false,
  defaultOpen = false,
}: FieldProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [isEditing, setIsEditing] = useState(false);
  const canOpen = getChildEntries(data).length > 0;
  const isLeaf = isPrimitive(data);

  const open = () => setIsOpen(!isOpen);
  const startEditing = () => setIsEditing(true);

  return (
    <>
      <Row depth={depth} onClick={canOpen ? open : isLeaf && editable ? startEditing : undefined}>
        <RowKey>{name}</RowKey>
        {canOpen && <Chevron open={isOpen} />}
        <RowValue>
          {isLeaf && isEditing ? (
            <ValueInput
              value={data}
              onDone={(next) => {
                setIsEditing(false);
                if (next !== undefined && next !== data) onEdit(path, next);
              }}
            />
          ) : (
            <span className={cx(!isLeaf && styles.quiet, isLeaf && editable && styles.editable)}>
              {previewValue(data)}
            </span>
          )}
        </RowValue>
      </Row>
      {canOpen && isOpen && <Fields data={data} depth={depth + 1} path={path} onEdit={onEdit} />}
    </>
  );
}

interface ValueInputProps {
  /** Only where the text starts. Later changes never reach what is being typed. */
  value: Primitive;
  /** Enter and leaving the field hand over a value, Escape does not. */
  onDone: (value?: Primitive) => void;
}

function ValueInput({ value, onDone }: ValueInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const isDone = useRef(false);

  // The autofocus attribute only works once per document.
  useLayoutEffect(() => {
    ref.current!.focus();
    ref.current!.select();
  }, []);

  // Removing the focused input can blur it, which must not report a second time.
  const finish = (next?: Primitive) => {
    if (isDone.current) return;
    isDone.current = true;
    onDone(next);
  };

  return (
    <input
      ref={ref}
      className={styles.input}
      defaultValue={String(value)}
      onBlur={(e) => finish(parseAs(value, e.currentTarget.value))}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(parseAs(value, e.currentTarget.value));
        else if (e.key === 'Escape') finish();
        e.stopPropagation();
      }}
    />
  );
}
