import { R, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Pace, Time } from '../../time/traits';
import { Frame, WebGPURenderer } from './traits';

function format(mass: number) {
  const exponent = Math.floor(Math.log10(mass));
  return `${(mass / 10 ** exponent).toFixed(1)}×10^${exponent} M☉`;
}

export function formatReadout(world: World) {
  const { stellarMass } = world.get(Frame)!;
  const lines = [
    `${(world.get(Time)!.elapsed / 1000).toFixed(2)} Gyr`,
    `running at  ${world.get(Pace)!.rate.toFixed(2)} Myr/s`,
    `stars       ${stellarMass > 0 ? format(stellarMass) : '-'}`,
  ];
  world.query(R(BlackHole)).each((hole) => {
    lines.push(`black hole  ${format(hole.mass)}`);
    lines.push(`feeding at  ${(hole.eddingtonRatio * 100).toPrecision(2)}% of Eddington`);
  });
  const darkMatter = world.get(WebGPURenderer)!.layers.darkMatter.visible ? 'hide' : 'show';
  lines.push('', `d           ${darkMatter} dark matter`);
  return lines.join('\n');
}
