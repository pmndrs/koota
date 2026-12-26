import type { MouseEvent, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './canvas.module.css';
import { cx } from './cx';
import { useTween } from './use-tween';

interface Size {
  width: number;
  height: number;
}

/** Where the drawing is on the canvas and how large. */
interface View {
  x: number;
  y: number;
  scale: number;
}

function lerpView(from: View, to: View, t: number): View {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    scale: from.scale + (to.scale - from.scale) * t,
  };
}

function clampScale(scale: number, max: number) {
  return Math.max(0.25, Math.min(scale, max));
}

function fitView(drawing: Size, { width, height }: Size): View {
  if (drawing.width === 0 || drawing.height === 0) return { x: 0, y: 0, scale: 1 };
  const room = Math.min((width - 16) / drawing.width, (height - 16) / drawing.height);
  const scale = clampScale(room, 1.2);
  return {
    x: (width - drawing.width * scale) / 2,
    y: (height - drawing.height * scale) / 2,
    scale,
  };
}

interface CanvasProps {
  /** The size of what is drawn. Another object fits it into view, unless the user has moved it. */
  drawing: Size;
  /** Bump to fit it again, e.g. from a button. */
  fitSignal?: number;
  /** Shown in place of the drawing while there is none. */
  empty?: ReactNode;
  /** HTML that lies over the drawing and is not scaled with it. */
  overlay?: (view: View, size: Size) => ReactNode;
  /** The drawing, as SVG. */
  children: ReactNode;
}

/** A drawing to drag and to zoom with the wheel. What a drag ends on is not clicked. */
export function Canvas({ drawing, fitSignal = 0, empty, overlay, children }: CanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size>({ width: 258, height: 240 });
  const isEmpty = Boolean(empty);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const update = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The view fits the drawing until the user takes control, then stays put across updates.
  const [autoFit, setAutoFit] = useState(true);
  const [target, setTarget] = useState(() => fitView(drawing, size));
  const immediateRef = useRef(false);
  const view = useTween(target, lerpView, immediateRef);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    if (fitSignal > 0) setAutoFit(true);
  }, [fitSignal]);

  useEffect(() => {
    if (!autoFit) return;
    immediateRef.current = false;
    setTarget(fitView(drawing, size));
  }, [autoFit, drawing, size, fitSignal]);

  const moveView = useCallback((next: View) => {
    immediateRef.current = true;
    setAutoFit(false);
    setTarget(next);
  }, []);

  // Zooms around the cursor. A native listener can keep the page from scrolling.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = svg.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const current = viewRef.current;
      const scale = clampScale(current.scale * Math.exp(-e.deltaY * 0.0015), 4);
      const k = scale / current.scale;
      moveView({ x: x - (x - current.x) * k, y: y - (y - current.y) * k, scale });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [moveView, isEmpty]);

  const dragRef = useRef<{ x: number; y: number; view: View } | null>(null);
  const hasMovedRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  const startDrag = (e: MouseEvent) => {
    if (e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, view: viewRef.current };
    hasMovedRef.current = false;
    setIsDragging(true);
  };

  const drag = (e: MouseEvent) => {
    if (!dragRef.current) return;
    const { x, y, view } = dragRef.current;
    const dx = e.clientX - x;
    const dy = e.clientY - y;
    if (!hasMovedRef.current && Math.hypot(dx, dy) < 3) return;
    hasMovedRef.current = true;
    moveView({ x: view.x + dx, y: view.y + dy, scale: view.scale });
  };

  const endDrag = () => {
    dragRef.current = null;
    setIsDragging(false);
  };

  return (
    <div ref={wrapperRef} className={styles.wrapper}>
      {isEmpty ? (
        empty
      ) : (
        <>
          <svg
            ref={svgRef}
            width={size.width}
            height={size.height}
            className={cx(styles.svg, isDragging && styles.dragging)}
            onMouseDown={startDrag}
            onMouseMove={drag}
            onMouseUp={endDrag}
            onMouseLeave={endDrag}
            onClickCapture={(e) => {
              if (hasMovedRef.current) e.stopPropagation();
            }}
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>{children}</g>
          </svg>
          {overlay?.(view, size)}
        </>
      )}
    </div>
  );
}
