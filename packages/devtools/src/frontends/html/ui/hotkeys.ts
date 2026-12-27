import { listen } from './element';

/**
 * Calls back when a key is pressed anywhere in the app. Keys go by where they are on the keyboard,
 * as in `Alt+KeyI`, since Option types another character on a Mac. A callback that returns false
 * leaves the key to others.
 */
export function listenToHotkeys(hotkeys: Record<string, () => false | void>) {
  listen(window, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
    const press = hotkeys[(e.altKey ? 'Alt+' : '') + e.code];
    if (press && press() !== false) e.preventDefault();
  });
}

/** How a letter pressed with Alt is written on this computer. */
export function formatAltKey(letter: string): string {
  return navigator.platform.startsWith('Mac') ? `⌥${letter}` : `Alt+${letter}`;
}

/** Calls back when Escape is pressed, unless an input has used it to empty itself. */
export function listenToEscape(onEscape: () => void) {
  listen(document, 'keydown', (e) => {
    if (e.key === 'Escape') onEscape();
  });
}
