import { cx } from './cx';
import { h } from './element';
import { createState, once } from './refresh';
import styles from './strip.module.css';
import { Tooltip } from './tooltip';
import { each, when } from './view';

export interface StripPart {
  key: string | number;
  /** How long it took, next to the others. */
  time: number;
  /** Names it for a screen reader, when it can be clicked. */
  name?: string;
  label: string;
  /** A quiet second line of the label. */
  detail?: string;
  onclick?: () => void;
}

interface StripProps {
  parts: () => StripPart[];
  /** Compares the parts by their height, as bars, and not by their width. */
  bars?: boolean;
}

/**
 * What took time, in order. The longer it took, the larger and the brighter it is, and each part
 * says what it is as soon as the mouse is on it.
 */
export function Strip({ parts, bars }: StripProps): HTMLElement {
  const pointed = createState<{ anchor: HTMLElement; part: () => StripPart } | null>(null);
  const getLongest = once(() => Math.max(...parts().map(({ time }) => time)) || 1);

  return h(
    'div',
    {
      class: cx(styles.strip, bars && styles.bars),
      style: { '--parts': () => parts().length },
      onmouseleave: () => pointed.set(null),
    },
    each(
      parts,
      ({ key }) => key,
      ({ name, onclick }, part) => {
        const point = (e: { currentTarget: HTMLElement }) =>
          pointed.set({ anchor: e.currentTarget, part });
        return h(
          onclick ? 'button' : 'span',
          {
            'aria-label': name,
            class: styles.part,
            style: {
              '--share': () => part().time / getLongest(),
              'flex-grow': () => (bars ? 1 : part().time),
            },
            onmouseenter: point,
            ...(onclick && {
              onclick: () => part().onclick?.(),
              onfocus: point,
              onblur: () => pointed.set(null),
            }),
          },
          h('span', {})
        );
      }
    ),
    when(
      () => (pointed()?.anchor.isConnected ? pointed() : null),
      ({ anchor, part }) =>
        Tooltip(
          { anchor },
          h('div', {}, () => part().label),
          part().detail && h('div', { class: styles.detail }, () => part().detail!)
        )
    )
  );
}
