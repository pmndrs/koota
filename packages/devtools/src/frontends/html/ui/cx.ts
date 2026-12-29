import { get, type Live } from './view';

type Names = string | false | undefined | Record<string, Live<boolean | undefined>>;

/** Joins class names. One that comes and goes is a key, with whether it applies as its value. */
export function cx(...names: Names[]): Live<string> {
  const fixed = names.filter((name) => typeof name === 'string').join(' ');
  const others = names.flatMap((name) => (typeof name === 'object' ? Object.entries(name) : []));
  const join = () => {
    let all = fixed;
    for (const [name, applies] of others) if (get(applies)) all += ` ${name}`;
    return all;
  };
  return others.some(([, applies]) => typeof applies === 'function') ? join : join();
}
