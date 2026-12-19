import { KILOPARSEC } from '../../units';

export function formatValue(value: number) {
  if (value === 0) return '0';
  if (value >= 0.001 && value < 1e5) return String(Number(value.toPrecision(3)));
  const [mantissa, exponent] = value.toExponential(2).split('e');
  const power = exponent
    .replace('+', '')
    .replace(/[-0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹⁻'[c === '-' ? 10 : Number(c)]);
  return `${mantissa}×10${power}`;
}

export function mass(value: number) {
  return `${formatValue(value)} M☉`;
}

function distance(kpc: number) {
  if (kpc >= 1) return { value: kpc, unit: 'kpc' };
  if (kpc >= 1e-5) return { value: 1000 * kpc, unit: 'pc' };
  const km = (kpc * KILOPARSEC) / 1000;
  const au = km / 149_597_870.7;
  return au >= 0.01 ? { value: au, unit: 'AU' } : { value: km, unit: 'km' };
}

export function formatDistance(kpc: number) {
  const { value, unit } = distance(kpc);
  const rounded = Number(value.toPrecision(3));
  return `${unit === 'km' ? rounded.toLocaleString('en-US') : rounded} ${unit}`;
}
