import type { World } from 'koota';
import { useEffect } from 'react';
import { cameraActions } from '../../camera/actions';
import { inputActions } from '../../input/actions';
import { pigActions } from '../../pigs/actions';
import { ridingActions } from '../../riding/actions';
import { terrainActions } from '../../terrain/actions';
import { itemActions } from '../../items/actions';
import { Player } from '../../player/traits';
import { hotbar } from '../../items/hotbar';
import { Position } from '../../transform';

export function useKeyboard(world: World) {
  useEffect(() => {
    const keys = new Set<string>();
    const updateControls = () => {
      const isHeld = (...names: string[]) => Number(names.some((name) => keys.has(name)));
      inputActions(world).set({
        x: isHeld('arrowright', 'd') - isHeld('arrowleft', 'a'),
        y: isHeld('arrowup', 'w') - isHeld('arrowdown', 's'),
        jump: keys.has(' '),
      });
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (keys.has(key)) return;
      keys.add(key);
      updateControls();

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
      keys.delete(event.key.toLowerCase());
      updateControls();
    };
    const releaseKeys = () => {
      keys.clear();
      updateControls();
    };
    window.addEventListener('blur', releaseKeys);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('blur', releaseKeys);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      releaseKeys();
    };
  }, [world]);
}

export function usePointer(world: World) {
  useEffect(() => {
    const { turn } = inputActions(world);
    const { swingTool, stopMining } = itemActions(world);
    // Where the pointer was last seen while dragging.
    let last: { x: number; y: number } | null = null;

    // The primary button swings on press, like Minecraft's attack key, and lets go of any mined
    // block on release.
    const handlePointerDown = (event: PointerEvent) => {
      last = { x: event.clientX, y: event.clientY };
      if (event.button === 0) swingTool();
    };
    const handlePointerMove = (event: PointerEvent) => {
      if (!last) return;
      // Dragging across the window turns the view once around, following the drag.
      turn(
        (-2 * Math.PI * (event.clientX - last.x)) / window.innerWidth,
        (-2 * Math.PI * (event.clientY - last.y)) / window.innerHeight
      );
      last = { x: event.clientX, y: event.clientY };
    };
    const releasePointer = () => {
      last = null;
      stopMining();
    };
    window.addEventListener('blur', releasePointer);
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', releasePointer);

    return () => {
      window.removeEventListener('blur', releasePointer);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', releasePointer);
      window.removeEventListener('pointercancel', releasePointer);
    };
  }, [world]);
}

export function useWheel(world: World) {
  useEffect(() => {
    const handleWheel = (event: WheelEvent) => {
      // Keep wheel input in the scene.
      event.preventDefault();

      // Normalize pixel, line, and page deltas to wheel notches.
      const scale = [1 / 100, 1 / 3, 1];
      inputActions(world).zoom(event.deltaY * (scale[event.deltaMode] ?? scale[0]));
    };

    window.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      window.removeEventListener('wheel', handleWheel);
    };
  }, [world]);
}
