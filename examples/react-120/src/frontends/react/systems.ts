import { R, type World } from 'koota';
import { Ball, Position } from '../../balls/traits';
import { Scale } from '../../springs/traits';
import { BallElement } from './traits';

export function syncBallTransform(world: World) {
  world.query(R(Ball, Position, Scale, BallElement)).each(({ radius }, position, scale, ref) => {
    const translateCss = `translate(${position.x - radius}px, ${position.y - radius}px)`;
    const scaleCss = `scale(${scale.value})`;
    ref.style.transform = `${translateCss} ${scaleCss}`;
  });
}
