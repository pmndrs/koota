import { fpsActions } from '@examples/fps';
import type { Entity } from 'koota';
import { useActions, useQuery, useTrait, useWorld } from 'koota/react';
import { useCallback, useEffect, useRef, type PointerEvent } from 'react';
import { ballActions } from '../../balls/actions';
import { Ball, Bounds, Position } from '../../balls/traits';
import { inputActions } from '../../input/actions';
import { renderFrame } from '../schedule';
import { BallElement } from '../traits';

export function Balls() {
  const world = useWorld();
  const balls = useQuery(Ball, Position);

  useEffect(() => {
    const fps = fpsActions(world);
    fps.mount(document.body);
    const { cancel } = inputActions(world);
    function resize() {
      world.set(Bounds, { width: window.innerWidth, height: window.innerHeight });
    }
    function frame(now: number) {
      renderFrame(world, now);
      frameId = requestAnimationFrame(frame);
    }
    window.addEventListener('resize', resize);
    window.addEventListener('blur', cancel);
    let frameId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(frameId);
      fps.unmount();
      window.removeEventListener('resize', resize);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [world]);

  return balls.map((entity) => <BallView key={entity} entity={entity} />);
}

function BallView({ entity }: { entity: Entity }) {
  const world = useWorld();
  const { hover } = useActions(ballActions);
  const { grab, move, release } = useActions(inputActions);
  const ball = useTrait(entity, Ball);
  // Only the pointer that grabbed the ball can move or release it.
  const grabbedBy = useRef<number | null>(null);
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      entity.add(BallElement(element));
      return () => {
        if (entity.isAlive()) entity.remove(BallElement);
      };
    },
    [world, entity]
  );
  if (!ball) return null;
  const { radius, color } = ball;

  function handleGrab(event: PointerEvent<HTMLDivElement>) {
    if (!grab(entity, { x: event.clientX, y: event.clientY }, entity.get(Position)!)) return;
    grabbedBy.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function handleMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId === grabbedBy.current) {
      move(entity, { x: event.clientX, y: event.clientY });
    }
  }
  function handleRelease(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== grabbedBy.current) return;
    grabbedBy.current = null;
    release(entity);
  }

  return (
    <div
      ref={attach}
      className="ball"
      style={{
        width: radius * 2,
        height: radius * 2,
        backgroundColor: `rgb(${color.r}, ${color.g}, ${color.b})`,
      }}
      onPointerEnter={() => hover(entity)}
      onPointerDown={handleGrab}
      onPointerMove={handleMove}
      onPointerUp={handleRelease}
      onPointerCancel={handleRelease}
      onLostPointerCapture={handleRelease}
    />
  );
}
