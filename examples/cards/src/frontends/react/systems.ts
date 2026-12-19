import { R, system } from 'koota';
import { clamp } from 'math';
import { cardSize } from '../../cards/size';
import { Position, Rotation, Scale } from '../../cards/traits';
import { Viewport } from '../../input/traits';
import { CardElement } from './traits';

export const syncToDOM = system((world) => {
  const { width, height } = world.get(Viewport)!;
  world
    .query(R(CardElement, Position, Rotation, Scale))
    .each((element, position, rotation, scale) => {
      const px = position.x;
      const py = position.y;
      const sx = scale.x;
      const sy = scale.y;
      const rz = rotation.z;
      element.style.transform = `translate(${px}px, ${py}px) perspective(1000px) translateZ(${position.z}px) scale3d(${sx}, ${sy}, ${scale.z}) rotateX(${rotation.x}deg) rotateY(${rotation.y}deg) rotateZ(${rz}deg)`;
      if (element.hasAttribute('data-inspected')) {
        const zoom = Math.min(1.24, (width - 20) / cardSize.width, (height - 20) / cardSize.height);
        const insetX = (cardSize.width * zoom) / 2 + 10;
        const insetY = (cardSize.height * zoom) / 2 + 10;
        const x = clamp(px, insetX, width - insetX);
        const y = clamp(py - 64, insetY, height - insetY);
        // Undo the fan rotation so the lift and edge bounds use screen coordinates.
        element.style.setProperty(
          '--inspect-transform',
          `rotate(${-rz}deg) translate(${(x - px) / sx}px, ${(y - py) / sy}px) scale(${zoom / sx})`
        );
      }
    });
});
