import { Not, R, system } from 'koota';
import type { InstancedStandardMaterial } from 'pixi3d/pixi7';
import { Circle, Position, Velocity } from '../../bodies/traits';
import { Repulsor } from '../../repulsors/traits';
import { CircleInstance } from './traits';

// An unlit material draws its color as it is, so encode it from linear light.
function toSrgb(linear: number) {
  return linear ** (1 / 2.2);
}

export const syncInstances = system((world) => {
  world.query(R(Position, Circle, CircleInstance)).each(({ x, y }, { radius }, instance) => {
    instance.position.set(x, y, 0);
    instance.scale.set(radius);
  });
});

// Faster bodies are brighter. Repulsors keep the color they start with.
export const colorBodies = system((world) => {
  world.query(R(Velocity, CircleInstance), Not(Repulsor)).each((velocity, { material }) => {
    const intensity = Math.min(Math.hypot(velocity.x, velocity.y) / 800, 1);
    const color = (material as InstancedStandardMaterial).baseColor;
    color.r = toSrgb(Math.max(0, intensity - 0.2) / 0.8);
    color.g = toSrgb(Math.max(0, intensity - 0.7) / 0.3);
    color.b = toSrgb(0.4 + intensity * 0.6);
  });
});
