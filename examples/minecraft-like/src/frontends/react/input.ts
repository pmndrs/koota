import type { World } from 'koota';
import { useEffect } from 'react';
import { cameraActions } from '../../camera/actions';
import { pigActions } from '../../pigs/actions';
import { ridingActions } from '../../riding/actions';
import { terrainActions } from '../../terrain/actions';
import { itemActions } from '../../items/actions';
import { Player } from '../../player/traits';
import { hotbar } from '../../items/hotbar';
import { Position } from '../../transform';
import { Keys, Pointer, Wheel } from '../../input/traits';

export function useKeyboard(world: World) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const keys = world.get(Keys)!;
      if (keys.has(key)) return;
      world.set(Keys, new Set(keys).add(key));

      if (key === 'f') cameraActions(world).togglePerspective();
      if (key === 'r') {
        const position = world.queryFirst(Player, Position)?.get(Position);
        if (position) pigActions(world).spawnNear(position);
      }
      if (key === 'e') ridingActions(world).requestToggle();
      if (key === 'g') terrainActions(world).generate();
      const item = hotbar[Number(key) - 1];
      if (item) itemActions(world).selectForPlayer(item);
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      const keys = new Set(world.get(Keys)!);
      keys.delete(event.key.toLowerCase());
      world.set(Keys, keys);
    };
    const releaseKeys = () => world.set(Keys, new Set<string>());
    window.addEventListener('blur', releaseKeys);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('blur', releaseKeys);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [world]);
}

export function usePointer(world: World) {
  useEffect(() => {
    const toNdcX = (event: PointerEvent) => (event.clientX / window.innerWidth) * 2 - 1;
    const toNdcY = (event: PointerEvent) => -(event.clientY / window.innerHeight) * 2 + 1;

    const handlePointerButtons = (event: PointerEvent) => {
      const pointer = world.get(Pointer)!;
      // Prevent a jump on the next move.
      pointer.position.set(toNdcX(event), toNdcY(event));
      pointer.buttons = event.buttons;

      world.set(Pointer, pointer);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const pointer = world.get(Pointer)!;
      const x = toNdcX(event);
      const y = toNdcY(event);

      // Preserve moves between frames.
      pointer.delta.x += x - pointer.position.x;
      pointer.delta.y += y - pointer.position.y;
      pointer.position.set(x, y);

      world.set(Pointer, pointer);
    };

    const releasePointer = () => world.set(Pointer, { buttons: 0 });
    window.addEventListener('blur', releasePointer);
    window.addEventListener('pointerdown', handlePointerButtons);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerButtons);
    window.addEventListener('pointercancel', handlePointerButtons);

    return () => {
      window.removeEventListener('blur', releasePointer);
      window.removeEventListener('pointerdown', handlePointerButtons);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerButtons);
      window.removeEventListener('pointercancel', handlePointerButtons);
    };
  }, [world]);
}

export function useWheel(world: World) {
  useEffect(() => {
    const handleWheel = (event: WheelEvent) => {
      // Keep wheel input in the scene.
      event.preventDefault();

      const wheel = world.get(Wheel)!;
      // Normalize pixel, line, and page deltas to wheel notches.
      const scale = [1 / 100, 1 / 3, 1];
      wheel.delta += event.deltaY * (scale[event.deltaMode] ?? scale[0]);

      world.set(Wheel, wheel);
    };

    window.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      window.removeEventListener('wheel', handleWheel);
    };
  }, [world]);
}
