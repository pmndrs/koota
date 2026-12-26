import { useEffect } from 'react';

/**
 * Calls back when a key is pressed anywhere in the app. Keys go by where they are on the keyboard,
 * as in `Alt+KeyI`, since Option types another character on a Mac.
 */
export function useHotkeys(hotkeys: Record<string, () => void>) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
      const press = hotkeys[(e.altKey ? 'Alt+' : '') + e.code];
      if (!press) return;
      e.preventDefault();
      press();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
}

/** How a letter pressed with Alt is written on this computer. */
export function formatAltKey(letter: string): string {
  return navigator.platform.startsWith('Mac') ? `⌥${letter}` : `Alt+${letter}`;
}
