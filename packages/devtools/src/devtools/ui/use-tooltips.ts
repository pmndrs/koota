import type { MouseEvent } from 'react';
import { useEffect, useRef, useState } from 'react';

/**
 * Makes the tooltips in an element wait until the mouse has rested on one of them. From then on
 * each one shows at once, until the mouse has been off them for a moment.
 */
export function useTooltips() {
  const [isOn, setIsOn] = useState(false);
  const wasOver = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const move = (isOver: boolean) => {
    // Leaving counts once, or a mouse that keeps moving would put off the end.
    if (isOver || wasOver.current) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setIsOn(isOver), isOver ? 500 : 300);
    }
    wasOver.current = isOver;
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    'data-tooltips': isOn,
    onMouseMove: (e: MouseEvent) => move((e.target as Element).closest('[data-tooltip]') !== null),
    onMouseLeave: () => move(false),
  };
}
