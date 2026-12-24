import type { World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Measurements } from '../../measurements/traits';
import { Pace, Time } from '../../time/traits';
import { hydrogenDensity, SOLAR_METALLICITY } from '../../units';
import { viewPosition } from './camera';
import { formatDistance, formatValue, mass } from './format';
import { Marker, OrbitCamera } from './traits';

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

// Keep the ruler fixed on screen and measure its span at the camera target.
function scaleBar(kpcPerPixel: number, zoom: number) {
  const width = 120;
  return { width, label: formatDistance(width * kpcPerPixel), zoom };
}

// Project the same smoothed positions as the renderer, relative to the camera target.
function projectMarkers(world: World) {
  const camera = world.get(OrbitCamera)!;
  const { projection, orbit } = camera;
  return world
    .query(BlackHole, Marker)
    .toArray()
    .map((body) => {
      const id = body.get(BlackHole)!.id;
      const [x, y, z] = viewPosition(camera, ...body.get(Marker)!.position);
      return {
        id,
        x: (1 - (projection[0] * x) / z) / 2,
        y: (1 + (projection[5] * y) / z) / 2,
        visible: z < 0 && orbit[0] > 0.001,
      };
    });
}

export function formatReadout(world: World, height: number, edit = 0) {
  const { orbit, fov, zoomLevel, focusId } = world.get(OrbitCamera)!;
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
    (focusId === 1 ? 'to center' : 'to #' + focusId).padEnd(16) + formatDistance(orbit[0]),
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
  const bodies = world
    .query(BlackHole)
    .toArray()
    .map((body) => ({
      hole: body.get(BlackHole)!,
      at: body.get(Position),
    }))
    .sort((a, b) => a.hole.id - b.hole.id);
  const ids = bodies.map(({ hole }) => hole.id);
  const focused = bodies.find(({ hole }) => hole.id === focusId);
  const mergers = bodies.reduce((sum, { hole }) => sum + hole.mergedIds.length, 0);
  if (bodies.length > 1 || mergers) {
    lines.push(`black holes     ${bodies.length}`, `mergers         ${mergers}`);
  }
  if (focused) {
    const { hole, at } = focused;
    lines.push(
      '',
      bodies.length > 1 ? `BLACK HOLE #${hole.id}` : 'BLACK HOLE',
      `mass            ${mass(hole.mass)}`,
      `nuclear stars   ${mass(hole.nuclearMass)}`,
      `horizon radius  ${formatDistance(2 * hole.gravitationalRadius)}`,
      `gas density     ${formatValue(hydrogenDensity(hole.gasDensity))} H/cm³`,
      `sample radius   ${hole.inflowRadius ? formatDistance(hole.inflowRadius) : '-'}`,
      `inflow          ${rate(hole.inflowRate, fixedDigits)}`,
      `accretion       ${rate(hole.accretionRate)}`,
      `feeding at      ${percentage(hole.eddingtonRatio)} of Eddington`
    );
    if (at && bodies.length > 1) {
      for (const body of bodies) {
        if (body === focused || !body.at) continue;
        const { hole: other, at: pos } = body;
        const distance = Math.hypot(pos.x - at.x, pos.y - at.y, pos.z - at.z);
        lines.push(`to #${other.id}`.padEnd(16) + formatDistance(distance));
      }
    }
  }
  return {
    focusId,
    ids,
    mergers,
    markers: ids.length > 1 ? projectMarkers(world) : [],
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
