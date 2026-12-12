import { R, type World } from 'koota';
import { Ball, Position } from '../../balls/traits';
import { Scale } from '../../springs/traits';
import { BallElement } from './traits';

export function syncBallTransform(world: World) {
  world.query(R(Ball, Position, Scale, BallElement)).eachRow((ball, position, scale, refs, row) => {
    const radius = ball.radius[row];
    const translateCss = `translate(${position.x[row] - radius}px, ${position.y[row] - radius}px)`;
    const scaleCss = `scale(${scale.value[row]})`;
    refs[row].style.transform = `${translateCss} ${scaleCss}`;
  });
}
