import { R, type World } from 'koota';
import { clamp } from 'math';
import { cardSize } from '../../cards/size';
import { Position, Rotation, Scale } from '../../cards/traits';
import { Viewport } from '../../input/traits';
import { CardElement } from './traits';

export function syncToDOM(world: World) {
  const { width, height } = world.get(Viewport)!;
  world
    .query(R(CardElement, Position, Rotation, Scale))
    .eachRow((elements, position, rotation, scale, row) => {
      const element = elements[row];
      const px = position.x[row];
      const py = position.y[row];
      const sx = scale.x[row];
      const sy = scale.y[row];
      const rz = rotation.z[row];
      element.style.transform = `translate(${px}px, ${py}px) perspective(1000px) translateZ(${position.z[row]}px) scale3d(${sx}, ${sy}, ${scale.z[row]}) rotateX(${rotation.x[row]}deg) rotateY(${rotation.y[row]}deg) rotateZ(${rz}deg)`;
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
}
