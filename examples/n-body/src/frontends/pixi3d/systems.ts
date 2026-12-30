import { Index, Not, R, system } from 'koota';
import type { InstancedStandardMaterial } from 'pixi3d/pixi7';
import { Circle, Position, Velocity } from '../../bodies/traits';
import { Repulsor } from '../../repulsors/traits';
import { PixiScene } from './traits';

// An unlit material writes its color to the canvas as it is, so encode it from linear light.
function toSrgb(linear: number) {
  return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
}

/**
 * Places one instance of the circle per body. Repulsors come last, so they draw on top. Instances
 * are created as the count grows and hidden while no body needs them.
 */
export const syncInstances = system((world) => {
  const { app, circle: mesh } = world.get(PixiScene)!;

  const place = (index: number, { x, y }: { x: number; y: number }, radius: number) => {
    const instance = mesh.instances[index] ?? app.stage.addChild(mesh.createInstance());
    instance.visible = true;
    instance.position.set(x, y, 0);
    instance.scale.set(radius);
    return (instance.material as InstancedStandardMaterial).baseColor;
  };

  const bodies = world.query(R(Position, Velocity, Circle), Not(Repulsor), Index);
  bodies.each((position, velocity, circle, index) => {
    const color = place(index, position, circle.radius);
    // Faster bodies are brighter.
    const intensity = Math.min(Math.hypot(velocity.x, velocity.y) / 800, 1);
    color.r = toSrgb(Math.max(0, intensity - 0.2) / 0.8);
    color.g = toSrgb(Math.max(0, intensity - 0.7) / 0.3);
    color.b = toSrgb(0.4 + intensity * 0.6);
  });

  const repulsors = world.query(R(Position, Circle), Index, Repulsor);
  repulsors.each((position, circle, index) => {
    const color = place(bodies.length + index, position, circle.radius);
    color.r = 1;
    color.g = 0;
    color.b = 0;
  });

  const used = bodies.length + repulsors.length;
  for (let i = used; i < mesh.instances.length; i++) mesh.instances[i].visible = false;
});
