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
    .each((element, position, rotation, scale) => {
      element.style.transform = `translate(${position.x}px, ${position.y}px) perspective(1000px) translateZ(${position.z}px) scale3d(${scale.x}, ${scale.y}, ${scale.z}) rotateX(${rotation.x}deg) rotateY(${rotation.y}deg) rotateZ(${rotation.z}deg)`;
      if (element.hasAttribute('data-inspected')) {
        const zoom = Math.min(1.24, (width - 20) / cardSize.width, (height - 20) / cardSize.height);
        const insetX = (cardSize.width * zoom) / 2 + 10;
        const insetY = (cardSize.height * zoom) / 2 + 10;
        const x = clamp(position.x, insetX, width - insetX);
        const y = clamp(position.y - 64, insetY, height - insetY);
        // Undo the fan rotation so the lift and edge bounds use screen coordinates.
        element.style.setProperty(
          '--inspect-transform',
          `rotate(${-rotation.z}deg) translate(${(x - position.x) / scale.x}px, ${(y - position.y) / scale.y}px) scale(${zoom / scale.x})`
        );
      }
    });
}
