import { Or, type World } from 'koota';
import { DRAW_MODES } from 'pixi.js';
import { Color, Mesh3D, MeshGeometry3D, StandardMaterial } from 'pixi3d/pixi7';
import { BoxCollider } from '../../../physics/traits';
import { Pig } from '../../../pigs/traits';
import { Player } from '../../../player/traits';
import { Position } from '../../../transform';
import { PixiScene } from '../traits';
import { ColliderOutline, DebugOverlay } from './traits';

/** Outlines the colliders of characters and shows the clock and controls on the page. */
export function attachDebug(world: World, root: HTMLElement) {
  const { app } = world.get(PixiScene)!;

  const overlay = document.createElement('div');
  overlay.style.cssText = 'position: absolute; top: 0; right: 0; color: white; white-space: pre';
  root.append(overlay);
  world.add(DebugOverlay(overlay));

  // The corners of a unit cube count up in binary, so each edge flips one bit.
  const corners = Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1, i >> 2]);
  const edges = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((corner) =>
    [1, 2, 4].filter((bit) => !(corner & bit)).flatMap((bit) => [corner, corner | bit])
  );
  const geometry = Object.assign(new MeshGeometry3D(), {
    positions: { buffer: new Float32Array(corners.flat().map((value) => value - 0.5)) },
    indices: { buffer: new Uint16Array(edges) },
  });
  const material = new StandardMaterial();
  material.unlit = true;
  material.baseColor = new Color(1, 0, 0);
  material.drawMode = DRAW_MODES.LINES;
  material.state.depthTest = false;

  world.onEnter([Or(Player, Pig), Position, BoxCollider], (character) => {
    const outline = app.stage.addChild(new Mesh3D(geometry, material));
    outline.renderSortOrder = 1;
    outline.scale.set(...character.get(BoxCollider)!.size.toArray());
    character.add(ColliderOutline(outline));
  });
  world.onRemove(ColliderOutline, (character) => character.get(ColliderOutline)!.destroy());
}
