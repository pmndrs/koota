import { R, system } from 'koota';
import { Ball, Position } from '../../balls/traits';
import { Scale } from '../../springs/traits';
import { BallElement } from './traits';

export const syncBallTransform = system((world) => {
  world.query(R(Ball, Position, Scale, BallElement)).each((ball, position, scale, element) => {
    const radius = ball.radius;
    const translateCss = `translate(${position.x - radius}px, ${position.y - radius}px)`;
    const scaleCss = `scale(${scale.value})`;
    element.style.transform = `${translateCss} ${scaleCss}`;
  });
});
