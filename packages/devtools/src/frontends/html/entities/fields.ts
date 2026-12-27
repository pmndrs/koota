import type { ValuePath } from '../../../entities/edits';
import { CutText } from '../ui/cut-text';
import { h } from '../ui/element';
import { Fold } from '../ui/fold';
import { createState, derive } from '../ui/refresh';
import { Row, RowIcon } from '../ui/row';
import { ValueInput } from '../ui/value-input';
import { type Child, each, when } from '../ui/view';
import styles from './fields.module.css';
import { countChildren, getChildEntries, previewValue, roundNumber, truncate } from './value-preview';

type Primitive = number | string | boolean;

function isPrimitive(value: unknown): value is Primitive {
  return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean';
}

/** Own, writable data properties can be edited. Getters, frozen objects and the like cannot. */
function canEdit(parent: unknown, key: string): boolean {
  return Object.getOwnPropertyDescriptor(parent, key)?.writable === true;
}

/** Reads typed text as the type the value already has. Undefined when it does not fit. */
function parseAs(current: Primitive, text: string): Primitive | undefined {
  if (typeof current === 'string') return text;
  return text.trim() === '' || Number.isNaN(Number(text)) ? undefined : Number(text);
}

/** Leaves out decimals until a number fits. The digits before the point always stay. */
function fitNumber(value: number, size: number): string {
  let text = roundNumber(value, 6);
  for (let decimals = size - 2; text.length > size && decimals >= 0; decimals--) {
    text = String(Number(value.toFixed(decimals)));
  }
  return text;
}

/** A value as it was read. It is another reading after a write, also to something inside of it. */
export interface Reading {
  value: unknown;
}

/** Fields, which are closer together than rows that lead somewhere. */
export function FieldList(...fields: Child[]): HTMLElement {
  return h('div', { class: styles.fields }, ...fields);
}

/** The parts of a field that is only text. */
export function FieldText(name: string, text: Child): Child {
  return [CutText(name, { class: styles.name }), CutText(text, { class: styles.preview })];
}

interface FieldsProps {
  read: () => Reading;
  /** Path from the root value to this one, used to address edits. */
  path?: ValuePath;
  onEdit: (path: ValuePath, value: unknown) => void;
  /** Whether what is under a key always has the same length, so it can go on the line. */
  isTuple?: (key: string) => boolean;
  /** The part of the value to show, without which it is all of it. */
  from?: number;
  to?: number;
}

/**
 * Everything inside a value, one row each. More than a hundred come as rows that each open to a
 * hundred of them, or to ten thousand and so on, so only what is looked at is on the page.
 */
export function Fields(props: FieldsProps): Child {
  const { read, path = [], onEdit, isTuple, from = 0, to = Infinity } = props;
  const getEnd = derive(
    () => [read()],
    ({ value }) => Math.min(to, countChildren(value))
  );
  const getSize = () => {
    let size = 1;
    while (getEnd() - from > size * 100) size *= 100;
    return size;
  };

  return when(getSize, (size) => {
    if (size > 1) {
      const getStarts = derive(
        () => [Math.ceil((getEnd() - from) / size)],
        (length) => Array.from({ length }, (_, i) => from + i * size)
      );
      return each(
        getStarts,
        (start) => start,
        (start) => {
          const range = () => `${start} … ${Math.min(start + size, getEnd()) - 1}`;
          return Fold({ row: CutText(range, { class: styles.name }) }, () =>
            Fields({ ...props, from: start, to: start + size })
          );
        }
      );
    }

    const getKeys = derive(
      () => [read()],
      ({ value }) => getChildEntries(value, from, to).map(([key]) => key)
    );
    return each(
      getKeys,
      (key) => key,
      (key) =>
        Field({
          name: key,
          read: derive(
            () => [read()],
            ({ value }) => ({ value: (value as Record<string, unknown>)[key] })
          ),
          path: [...path, key],
          onEdit,
          editable: () => canEdit(read().value, key),
          inline: isTuple?.(key),
        })
    );
  });
}

interface FieldProps extends Pick<FieldsProps, 'read' | 'path' | 'onEdit'> {
  name: string;
  editable?: () => boolean;
  /** Puts up to four numbers on the line of their name. */
  inline?: boolean;
  defaultOpen?: boolean;
}

/**
 * One named value. What can be edited has the color of its type and is edited in place. Everything
 * else is grey, and opens if there is something in it.
 */
export function Field(props: FieldProps): Child {
  const { name, read, path = [], onEdit, editable, inline, defaultOpen } = props;

  // What the value is can change with a write, and then the field is another one.
  const getKind = derive(
    () => [read()],
    ({ value }) => {
      const count = countChildren(value);
      if (inline && count > 0 && count <= 4) {
        const entries = getChildEntries(value, 0, count);
        if (entries.every(([, n]) => typeof n === 'number'))
          return `tuple ${entries.map(([key]) => key).join()}`;
      }
      if (editable?.() && isPrimitive(value)) return typeof value;
      return count > 0 ? 'open' : 'closed';
    }
  );

  return when(getKind, (kind) => {
    if (kind === 'open' || kind === 'closed') {
      const text = derive(
        () => [read()],
        ({ value }) => previewValue(value)
      );
      return Fold({ canOpen: kind === 'open', defaultOpen, row: FieldText(name, text) }, () =>
        Fields({ read, path, onEdit })
      );
    }
    if (!kind.startsWith('tuple')) {
      const part = { label: name, path, read: () => read().value as Primitive };
      return EditableField(name, [part], onEdit);
    }
    const parts = getChildEntries(read().value, 0, 4).map(([key]) => ({
      label: `${name} ${key}`,
      path: [...path, key],
      read: () => (read().value as Record<string, number>)[key],
    }));
    return EditableField(name, parts, onEdit);
  });
}

interface FieldPart {
  label: string;
  path: ValuePath;
  read: () => Primitive;
}

/**
 * The numbers of a tuple, or else the one value there is. A click anywhere on the row turns its
 * values into inputs in place. A boolean only flips.
 */
function EditableField(
  name: string,
  parts: FieldPart[],
  onEdit: (path: ValuePath, value: Primitive) => void
): Child {
  /** The part that was clicked, while the row is being edited. */
  const edited = createState<number | null>(null);
  const [{ path, read }] = parts;
  const isBoolean = typeof read() === 'boolean';
  /** How many characters of a number there is room for. */
  const size = parts.length > 3 ? 5 : parts.length > 1 ? 6 : 12;
  const format = (value: Primitive) =>
    typeof value === 'number' ? fitNumber(value, size) : truncate(String(value), 200);

  const start = (e: MouseEvent) => {
    if (isBoolean) return onEdit(path, !read());
    const part = (e.target as Element).closest<HTMLElement>('[data-part]');
    edited.set(Number(part?.dataset.part ?? 0));
  };
  const finish = (e: FocusEvent & { currentTarget: HTMLElement }) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) edited.set(null);
  };
  const label = () => [RowIcon(), CutText(name, { class: styles.name })];

  return when(
    () => edited() === null,
    () =>
      Row(
        {
          onclick: start,
          ...(isBoolean && {
            role: 'checkbox',
            'aria-checked': () => read() as boolean,
            'aria-label': name,
          }),
        },
        label(),
        h('span', { class: styles.values }, ...parts.map(({ read }, i) => Value(i, read, format)))
      ),
    () =>
      Row(
        {},
        label(),
        h(
          'span',
          { class: styles.values, onfocusout: finish },
          ...parts.map(({ label, path, read }, i) =>
            ValueInput({
              label,
              value: () => String(read()),
              short: () => format(read()),
              autoFocus: i === edited(),
              onEdit: (text) => {
                const next = parseAs(read(), text);
                if (next !== undefined) onEdit(path, next);
              },
            })
          )
        )
      )
  );
}

/** One value on the row. All of it shows once the mouse rests on it, if there is no room for that. */
function Value(
  part: number,
  read: () => Primitive,
  format: (value: Primitive) => string
): HTMLElement {
  const type = typeof read() as 'number' | 'string' | 'boolean';
  const getText = derive(() => [read()], format);
  const getWhole = derive(
    () => [read()],
    (value) => truncate(String(value), 1000)
  );
  return h(
    'span',
    {
      class: `${styles.value} ${styles[type]}`,
      'data-part': part,
      'data-cut': getWhole,
      'data-tooltip': () => (getText() === getWhole() ? undefined : getWhole()),
    },
    () => (type === 'string' ? `"${getText()}"` : getText())
  );
}
