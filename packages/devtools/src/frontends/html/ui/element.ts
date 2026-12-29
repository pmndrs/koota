import { act, batch } from './refresh';
import { append, bind, type Child, type Live, onLeave } from './view';

type Handler<E> = (event: E & { currentTarget: HTMLElement }) => void;
type Handlers = { [K in keyof HTMLElementEventMap as `on${K}`]?: Handler<HTMLElementEventMap[K]> };
type Attribute = string | number | boolean | undefined;

export interface Props extends Handlers {
  class?: Live<string>;
  /** By the names they have in a style sheet. */
  style?: Record<string, Live<string | number | undefined>>;
  title?: Live<string | undefined>;
  hidden?: Live<boolean>;
  role?: Live<string | undefined>;
  tabindex?: Live<number | undefined>;
  type?: string;
  placeholder?: Live<string | undefined>;
  value?: string | number;
  [name: `aria-${string}` | `data-${string}`]: Live<Attribute>;
}

/** Moving the mouse changes nothing outside of the panel. Anything else a user does can. */
const isMove = (type: string) => /^(mouse|pointer|wheel|scroll)/.test(type);

function handle(target: EventTarget, type: string, handler: (event: any) => void, options?: object) {
  const run = isMove(type) ? batch : act;
  const listener = (event: Event) => run(() => handler(event));
  target.addEventListener(type, listener, options);
  return () => target.removeEventListener(type, listener, options);
}

/** Listens to something outside of what is being built, until that goes away. */
export function listen<K extends keyof WindowEventMap>(
  target: EventTarget,
  type: K,
  handler: (event: WindowEventMap[K]) => void,
  options?: AddEventListenerOptions
) {
  onLeave(handle(target, type, handler, options));
}

function setAttribute(element: Element, name: string, value: Attribute) {
  if (value === undefined || (name === 'hidden' && !value)) element.removeAttribute(name);
  else element.setAttribute(name, String(value));
}

/** Makes an element. A prop that is a function is kept up to date. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (name === 'style') {
      for (const [property, part] of Object.entries(value as NonNullable<Props['style']>)) {
        bind(part, (next) => element.style.setProperty(property, String(next ?? '')));
      }
    } else if (name.startsWith('on')) {
      handle(element, name.slice(2), value as Handler<Event>);
    } else {
      bind(value as Live<Attribute>, (next) => setAttribute(element, name, next));
    }
  }
  append(element, ...children);
  return element;
}

const SVG = 'http://www.w3.org/2000/svg';

/** Makes an element of a drawing. */
export function svg(
  tag: string,
  attributes: Record<string, string | number>,
  ...children: Element[]
): SVGElement {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}
