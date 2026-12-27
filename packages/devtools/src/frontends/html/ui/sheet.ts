import { h } from './element';
import { listenToEscape } from './hotkeys';
import { PaneContext } from './pane';
import { act, onShown } from './refresh';
import styles from './sheet.module.css';
import { trackDrag } from './track-drag';
import { type Child, onLeave, place } from './view';

interface SheetProps {
  /** Returns to the step before this one. */
  onBack?: () => void;
  onClose: () => void;
}

/**
 * Slides over the page to pick something, as tall as what is in it. It can be dragged, and a fling
 * or a drag past its middle closes it. Escape goes back a step or closes it. It plays its exit
 * before reporting the close so the parent can take it away.
 */
export function Sheet({ onBack, onClose }: SheetProps, ...children: Child[]): undefined {
  let isClosing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const close = (duration = 400, easing = '') => {
    if (isClosing) return;
    isClosing = true;
    backdrop.classList.add(styles.backdropExit);
    sheet.classList.add(styles.sheetExit);
    for (const { style } of [backdrop, sheet]) {
      style.animationDuration = `${duration}ms`;
      style.animationTimingFunction = easing;
    }
    timer = setTimeout(() => act(onClose), duration);
  };
  onLeave(() => clearTimeout(timer));

  /** Moves it down by a part of its height, or back to where it was. */
  const pullTo = (pull: number | null) => {
    backdrop.classList.toggle(styles.held, pull !== null);
    backdrop.style.setProperty('--shade', `${100 * (1 - Math.max(0, pull ?? 0))}%`);
    sheet.style.translate = pull === null ? '' : `0 ${100 * pull}%`;
  };

  const startDrag = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    if (isClosing || e.defaultPrevented) return;
    // A drag selects what is typed, and a list that has scrolled is not at its top to be pulled.
    for (let part = e.target as Element; part !== sheet; part = part.parentElement!) {
      if (part.tagName === 'INPUT' || part.scrollTop > 0) return;
    }

    const { height } = sheet.getBoundingClientRect();
    let pull = 0;
    trackDrag(e, {
      onMove: (_, y) => {
        // Upwards it only gives a little.
        pull = (y > 0 ? y : -10 * (1 - Math.exp(y / 50))) / height;
        pullTo(pull);
      },
      onEnd: (speed) => {
        // It goes on for a while, so a short fling gets as far as a long drag.
        if (pull + (speed * 300) / height < 0.5) return pullTo(null);
        close(Math.max(150, Math.min(height / Math.max(speed, 0.1), 400)), 'linear');
      },
    });
  };

  const sheet = h(
    'div',
    { class: styles.sheet, onpointerdown: startDrag },
    h('div', { class: styles.handle }),
    ...children
  );
  const backdrop = h(
    'div',
    {
      'data-sheet': '',
      class: styles.backdrop,
      onclick: (e) => e.target === e.currentTarget && close(),
    },
    sheet
  );
  pullTo(null);
  place(PaneContext.get()!, backdrop);

  // A search leaves fewer rows, and its field must not move away while it is typed in.
  onShown(() => {
    sheet.style.minHeight = `min(${sheet.offsetHeight}px, 100% - var(--header-height))`;
  });
  listenToEscape(() => {
    if (onBack && !isClosing) onBack();
    else close();
  });
}
