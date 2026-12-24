import { useEffect, useRef } from 'react';
import type { createDevtools } from '../create-devtools';
import type { DevtoolsProps } from '../devtools/devtools';

export type { DevtoolsProps };
export {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../traits';

/**
 * Mounts the devtools panel next to a React app. The panel renders into its
 * own root so it never shares a tree with the host and is loaded lazily to
 * keep it out of the app's initial bundle. It follows the world prop, and reads
 * the other props once.
 */
export function Devtools(props: DevtoolsProps) {
  const propsRef = useRef(props);
  const instanceRef = useRef<ReturnType<typeof createDevtools> | null>(null);

  useEffect(() => {
    propsRef.current = props;
    instanceRef.current?.update(props.world);
  });

  useEffect(() => {
    let isMounted = true;

    void import('../create-devtools').then(({ createDevtools }) => {
      if (!isMounted) return;
      const { world, ...options } = propsRef.current;
      instanceRef.current = createDevtools(world, options);
    });

    return () => {
      isMounted = false;
      instanceRef.current?.unmount();
      instanceRef.current = null;
    };
  }, []);

  return null;
}
