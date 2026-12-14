import { R, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Pace, Time } from '../../time/traits';
import { KILOPARSEC } from '../../units';
import { Frame, OrbitCamera, WebGPURenderer } from './traits';

function formatMass(mass: number) {
  const exponent = Math.floor(Math.log10(mass));
  return `${(mass / 10 ** exponent).toFixed(1)}×10^${exponent} M☉`;
}

function formatDistance(kpc: number) {
  if (kpc >= 1) return `${Number(kpc.toPrecision(3))} kpc`;
  if (kpc >= 1e-5) return `${Number((1000 * kpc).toPrecision(3))} pc`;
  const km = (kpc * KILOPARSEC) / 1000;
  const au = km / 149_597_870.7;
  if (au >= 0.01) return `${Number(au.toPrecision(3))} AU`;
  return `${Number(km.toPrecision(3))} km`;
}

export function formatReadout(world: World) {
  const { stellarMass } = world.get(Frame)!;
  const lines = [
    `${(world.get(Time)!.elapsed / 1000).toFixed(2)} Gyr`,
    `running at  ${world.get(Pace)!.rate.toFixed(2)} Myr/s`,
    `to center   ${formatDistance(world.get(OrbitCamera)!.orbit[0])}`,
    `stars       ${stellarMass > 0 ? formatMass(stellarMass) : '-'}`,
  ];
  world.query(R(BlackHole)).each((hole) => {
    lines.push(`black hole  ${formatMass(hole.mass)}`);
    lines.push(`feeding at  ${(hole.eddingtonRatio * 100).toPrecision(2)}% of Eddington`);
  });
  const darkMatter = world.get(WebGPURenderer)!.layers.darkMatter.visible ? 'hide' : 'show';
  lines.push('', `d           ${darkMatter} dark matter`);
  return lines.join('\n');
}
