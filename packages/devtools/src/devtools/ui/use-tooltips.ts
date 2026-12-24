import { useEffect, useRef, useState } from 'react';

/**
 * Makes the tooltips in an element wait until the mouse has rested on one of them. From then on
 * each one shows at once, until the mouse has been gone for a moment.
 */
export function useTooltips() {
  const [isOn, setIsOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const turn = (on: boolean, delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIsOn(on), delay);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    'data-tooltips': isOn,
    onMouseMove: () => turn(true, 500),
    onMouseLeave: () => turn(false, 300),
  };
}
