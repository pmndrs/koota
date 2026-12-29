import { cx } from '../ui/cx';
import { h } from '../ui/element';
import { formatAmount } from '../ui/format-count';
import { Chevron } from '../ui/icons';
import { observeSize } from '../ui/observe-size';
import { createState, derive } from '../ui/refresh';
import { type Live, when } from '../ui/view';
import styles from './archetype-names.module.css';

/** Keep both ends so names with a common prefix can still be told apart. */
function shortenName(name: string, room: number) {
  if (name.length <= room) return name;
  if (room < 3) return '…';
  const words = name.split(/(?=[A-Z])/);
  if (words.length > 2 && words[0].length + words.at(-1)!.length < room)
    return `${words[0]}…${words.at(-1)}`;
  const end = Math.floor((room - 1) / 2);
  return `${name.slice(0, room - end - 1)}…${name.slice(-end)}`;
}

/** Fill two lines with whole traits. Even in a narrow pane, show at least as many as a graph card. */
function previewCount(names: string[], room: number) {
  let left = room;
  let secondLine = false;
  let shown = 0;
  for (const [i, name] of names.entries()) {
    const length = Math.min(room, name.length);
    if (length > left) {
      if (secondLine) break;
      secondLine = true;
      left = room;
    }
    left -= length;
    if (i === names.length - 1) return names.length;
    // Leave room for the dots and the button after the last name.
    if (!secondLine || left >= 7) shown = i + 1;
    left--;
  }
  return Math.min(names.length, Math.max(3, shown));
}

interface ArchetypeNamesProps {
  names: string[];
  /** Marks them as what the archetype adds to the one above it. */
  isAdded: boolean;
  /** For an archetype that nothing is in. */
  isQuiet: Live<boolean>;
  /** Whether it shows the rest of the names. */
  open: () => boolean;
  onToggle: () => void;
}

/**
 * The traits of an archetype on up to two lines. The arrow after the last of them unfolds the rest
 * below.
 */
export function ArchetypeNames(props: ArchetypeNamesProps): HTMLElement {
  const { names, isAdded, isQuiet, open, onToggle } = props;
  const room = createState(30);
  const preview = derive(
    () => [room()],
    (room) => {
      const count = previewCount(names, room);
      const more = names.length - count;
      const traits = names.slice(0, count);
      const text = traits.map((name) => shortenName(name, room));
      const tooltip = text.some((name, i) => name !== traits[i]) ? traits.join(' ') : undefined;
      const last = more ? text.pop()! : '';
      return { more, last, tooltip, text: text.join(' ') || 'No table traits' };
    }
  );
  const action = () =>
    open() ? 'Show fewer traits' : `Show ${formatAmount(preview().more, 'more trait')}`;
  const control = () =>
    h(
      'span',
      { class: styles.control },
      h('span', { class: styles.dots, 'aria-hidden': true }, () => (open() ? '' : '...')),
      h(
        'button',
        {
          class: styles.more,
          type: 'button',
          'aria-expanded': open,
          'aria-label': action,
          'data-tooltip': action,
          onclick: (e) => {
            e.stopPropagation();
            onToggle();
          },
        },
        Chevron({ open })
      )
    );
  const label = h(
    'span',
    { class: styles.label, 'data-tooltip': () => preview().tooltip },
    () => preview().text,
    when(
      () => preview().more > 0,
      () => [' ', h('span', { class: styles.end }, () => preview().last, control())]
    ),
    when(
      () => open() && preview().more > 0 && preview(),
      ({ more }) => [h('br', {}), names.slice(-more).join(' ')]
    )
  );
  observeSize([label], () => room.set(Math.max(1, Math.floor(label.clientWidth / 6.05))));
  return h(
    'span',
    { class: cx(styles.names, isAdded && styles.added, { [styles.quiet]: isQuiet }) },
    label
  );
}
