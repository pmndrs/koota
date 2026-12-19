import { R, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Measurements } from '../../measurements/traits';
import { Pace, Time } from '../../time/traits';
import { G, KILOPARSEC, LIGHT_SPEED, SOLAR_METALLICITY } from '../../units';
import { OrbitCamera } from './traits';

function formatValue(value: number) {
  if (value === 0) return '0';
  if (value >= 0.001 && value < 1e5) return String(Number(value.toPrecision(3)));
  const [mantissa, exponent] = value.toExponential(2).split('e');
  const power = exponent
    .replace('+', '')
    .replace(/[-0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹⁻'[c === '-' ? 10 : Number(c)]);
  return `${mantissa}×10${power}`;
}

function mass(value: number) {
  return `${formatValue(value)} M☉`;
}

function rate(perMyr: number, format = formatValue) {
  return `${format(perMyr / 1e6)} M☉/yr`;
}

function fixedDigits(value: number) {
  if (value >= 100) return value.toFixed(0).padStart(4);
  const digits = value < 1 ? value.toFixed(2) : value.toPrecision(3);
  return digits.padStart(4);
}

function percentage(fraction: number) {
  return `${fixedDigits(fraction * 100)}%`;
}

function distance(kpc: number) {
  if (kpc >= 1) return { value: kpc, unit: 'kpc' };
  if (kpc >= 1e-5) return { value: 1000 * kpc, unit: 'pc' };
  const km = (kpc * KILOPARSEC) / 1000;
  const au = km / 149_597_870.7;
  return au >= 0.01 ? { value: au, unit: 'AU' } : { value: km, unit: 'km' };
}

function formatDistance(kpc: number) {
  const { value, unit } = distance(kpc);
  const rounded = Number(value.toPrecision(3));
  return `${unit === 'km' ? rounded.toLocaleString('en-US') : rounded} ${unit}`;
}

// Keep the ruler fixed on screen and measure its span at the camera target.
function scaleBar(kpcPerPixel: number, zoom: number) {
  const width = 120;
  return { width, label: formatDistance(width * kpcPerPixel), zoom };
}

export function formatReadout(world: World, height: number, edit = 0) {
  const { orbit, fov, zoomLevel } = world.get(OrbitCamera)!;
  const data = world.get(Measurements)!;
  const { gasMass, stellarMass, darkMatterMass } = data;
  const gas = mass(gasMass);
  const darkMatter = mass(darkMatterMass);
  const total = gasMass + stellarMass;
  const gasFraction = total ? percentage(gasMass / total) : '-';
  const { elapsed } = world.get(Time)!;
  const { speed, rate: achieved } = world.get(Pace)!;
  const lines = [
    `${(elapsed / 1000).toFixed(3)} Gyr`,
    speed ? `running at      ${achieved.toFixed(2)} Myr/s` : 'paused',
    `to center       ${formatDistance(orbit[0])}`,
    '',
    'GALAXY',
    `stars           ${mass(stellarMass)}`,
    `stellar R½      ${stellarMass ? formatDistance(data.halfMassRadius) : '-'}`,
    `rotation        ${data.rotation ? percentage(data.rotation) + ' of circular' : '-'}`,
    `gas             ${gas} (${gasFraction})`,
    `metallicity     ${gasMass ? formatValue(data.metallicity / SOLAR_METALLICITY) + ' Z☉' : '-'}`,
    `dark matter     ${darkMatter}`,
    `forming stars   ${rate(data.formationRate)}`,
    '',
    'PARTICLES',
    `dark matter     ${data.darkMatterCount.toLocaleString('en-US')}`,
    `gas             ${data.gasCount.toLocaleString('en-US')}`,
    `stars           ${data.starCount.toLocaleString('en-US')}`,
  ];
  world.query(R(BlackHole)).each((hole) => {
    lines.push(
      '',
      'BLACK HOLE',
      `mass            ${mass(hole.mass)}`,
      `horizon radius  ${formatDistance((2 * G * hole.mass) / LIGHT_SPEED ** 2)}`,
      `inflow          ${rate(hole.inflowRate, fixedDigits)}`,
      `accretion       ${rate(hole.accretionRate)}`,
      `feeding at      ${percentage(hole.eddingtonRatio)} of Eddington`
    );
  });
  return {
    text: lines.join('\n'),
    edit,
    gasCount: data.gasCount,
    darkMatterCount: data.darkMatterCount,
    starCount: data.starCount,
    gasMass: gas,
    darkMatterMass: darkMatter,
    scale: scaleBar((2 * orbit[0] * Math.tan(fov / 2)) / height, zoomLevel),
  };
}

export type Readout = ReturnType<typeof formatReadout>;
