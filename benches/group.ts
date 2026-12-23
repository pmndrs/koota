import { group as labsGroup } from '@pmndrs/labs';

/** Declares a group. One tagged `@control` is left out when the run asks for `--no-controls`. */
export function group(title: string, run: () => void) {
  if (process.env.KOOTA_BENCH_CONTROLS === 'off' && /@control\b/.test(title)) return;
  labsGroup(title, run);
}
