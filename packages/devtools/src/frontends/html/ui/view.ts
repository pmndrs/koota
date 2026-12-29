import { batch, keepFresh } from './refresh';

/** A value, or a function that gives the one there is now. */
export type Live<T> = T | (() => T);

function isLive<T>(value: Live<T>): value is () => T {
  return typeof value === 'function';
}

export function get<T>(value: Live<T>): T {
  return isLive(value) ? value() : value;
}

/** What a value turns into, which is up to date if the value is. */
export function map<T, R>(value: Live<T>, change: (value: T) => R): Live<R> {
  return isLive(value) ? () => change(value()) : change(value);
}

/** What an element can hold. A function is a text that is kept up to date. */
export type Child =
  Node | string | number | false | null | undefined | (() => string | number) | readonly Child[];

/** What keeps a part of the page up to date, for as long as that part is there. */
interface View {
  /** The contexts that are given around it. */
  contexts: object;
  updates: (() => void)[];
  cleanups: (() => void)[];
}

/** A part of the page that comes and goes as one, by the first and the last of its nodes. */
export interface Part {
  view: View;
  first: ChildNode;
  last: ChildNode;
}

// The page is built once from plain elements. What can change in it is a function, which every
// refresh calls again. An element is only written to when that function gives another value.

let current: View | undefined;

function getView(): View {
  if (!current) throw new Error('Only while a view is built');
  return current;
}

function buildIn<T>(view: View, build: () => T): T {
  const outer = current;
  current = view;
  try {
    return build();
  } finally {
    current = outer;
  }
}

/** Runs on each refresh, in the order of the page. */
export function onRefresh(update: () => void) {
  getView().updates.push(update);
}

/** Runs once the part that is being built goes away. */
export function onLeave(cleanup: () => void) {
  getView().cleanups.push(cleanup);
}

/** Hands over a value now, and again on each refresh that finds another one. */
export function bind<T>(value: Live<T>, write: (value: T) => void) {
  if (!isLive(value)) return write(value);
  let last = value();
  write(last);
  onRefresh(() => {
    const next = value();
    if (Object.is(next, last)) return;
    last = next;
    write(next);
  });
}

function listNodes(child: Child, nodes: Node[] = []): Node[] {
  if (child === false || child === null || child === undefined) return nodes;
  if (child instanceof Node) nodes.push(child);
  else if (typeof child === 'object') for (const item of child) listNodes(item, nodes);
  else {
    const text = new Text();
    bind(child, (value) => (text.data = String(value)));
    nodes.push(text);
  }
  return nodes;
}

export function append(element: Element, ...children: Child[]) {
  element.append(...listNodes(children));
}

/** Builds a part. Its content is what to put on the page. */
export function createPart(contexts: object, build: () => Child): Part & { content: Node } {
  const view: View = { contexts, updates: [], cleanups: [] };
  const child = buildIn(view, build);
  if (child instanceof Element) return { view, first: child, last: child, content: child };

  // What is in there can change by itself, so it is found between two empty texts.
  const [first, last, content] = [new Text(), new Text(), new DocumentFragment()];
  content.append(first, ...buildIn(view, () => listNodes(child)), last);
  return { view, first, last, content };
}

function listPart({ first, last }: Part): ChildNode[] {
  const nodes = [first];
  while (nodes[nodes.length - 1] !== last) nodes.push(nodes[nodes.length - 1].nextSibling!);
  return nodes;
}

export function refreshPart({ view }: Part) {
  for (const update of view.updates) update();
}

/** Ends a part, which can stay on the page as it is. */
export function endPart({ view }: Part) {
  for (const cleanup of view.cleanups) cleanup();
}

function removePart(part: Part) {
  endPart(part);
  for (const node of listPart(part)) node.remove();
}

/** The contexts around what is being built, for a part that is built later. */
export function getContexts(): object {
  return getView().contexts;
}

/**
 * Shows something for as long as there is a value, and builds it again for each other one. False,
 * null and undefined are no value.
 */
export function when<T>(
  value: Live<T>,
  build: (value: Exclude<T, false | null | undefined>) => Child,
  otherwise?: () => Child
): Child {
  const contexts = getContexts();
  const read = () => get(value) ?? false;
  const end = new Text();
  const make = () => {
    if (last !== false) return createPart(contexts, () => build(last as never));
    return otherwise && createPart(contexts, otherwise);
  };

  let last = read();
  let part = make();
  const content = part?.content;
  onRefresh(() => {
    const next = read();
    if (Object.is(next, last)) return part && refreshPart(part);
    last = next;
    if (part) removePart(part);
    part = make();
    if (part) end.before(part.content);
  });
  onLeave(() => part && endPart(part));
  return [content, end];
}

/** Leaves a part as it is for as long as this is true. */
export function hold(isHeld: () => boolean, build: () => Child): Child {
  const part = createPart(getContexts(), build);
  onRefresh(() => isHeld() || refreshPart(part));
  onLeave(() => endPart(part));
  return part.content;
}

/**
 * Shows each item of a list. One with the same key as before keeps what was built for it, which
 * reads the item there is now from the function it gets.
 */
export function each<T>(
  read: () => readonly T[],
  keyOf: (item: T, index: number) => unknown,
  build: (item: T, live: () => T) => Child
): Child {
  const contexts = getContexts();
  const end = new Text();
  let keys: unknown[] = [];
  let entries: { item: T; part: Part }[] = [];

  /** Brings the parts in step with the items, and returns those that were there before. */
  const update = (): Part[] => {
    const items = read();
    const nextKeys = items.map(keyOf);
    if (keys.length === nextKeys.length && keys.every((key, i) => Object.is(key, nextKeys[i]))) {
      entries.forEach((entry, i) => (entry.item = items[i]));
      return entries.map(({ part }) => part);
    }

    const left = new Map(keys.map((key, i) => [key, entries[i]]));
    const kept: Part[] = [];
    const next = items.map((item, i) => {
      const last = left.get(nextKeys[i]);
      if (last && left.delete(nextKeys[i])) {
        last.item = item;
        kept.push(last.part);
        return last;
      }
      const entry = { item } as { item: T; part: Part };
      entry.part = createPart(contexts, () => build(item, () => entry.item));
      return entry;
    });
    for (const { part } of left.values()) removePart(part);
    [keys, entries] = [nextKeys, next];

    // From the end, where each only has to come before the one after it.
    let after: ChildNode = end;
    for (const { part } of [...entries].reverse()) {
      if (part.last.nextSibling !== after) after.before(...listPart(part));
      after = part.first;
    }
    return kept;
  };

  const content = new DocumentFragment();
  content.append(end);
  update();
  onRefresh(() => {
    for (const part of update()) refreshPart(part);
  });
  onLeave(() => {
    for (const { part } of entries) endPart(part);
  });
  return content;
}

/** Puts something in an element elsewhere on the page, for as long as the part it comes from is there. */
export function place(target: Element, element: Element) {
  target.append(element);
  onLeave(() => element.remove());
}

/** Something that is known everywhere inside of a part of the page. */
export function createContext<T>(fallback: T) {
  const key = Symbol();
  return {
    /** What is given around the view that is being built. */
    get: (): T => {
      const contexts = getContexts() as Record<symbol, T>;
      return key in contexts ? contexts[key] : fallback;
    },
    give<R>(value: T, build: () => R): R {
      const { contexts, updates, cleanups } = getView();
      const inner = Object.create(contexts, { [key]: { value } });
      return buildIn({ contexts: inner, updates, cleanups }, build);
    },
  };
}

/** Puts a view on the page until the function it returns is called. */
export function mount(container: Element, build: () => Child): () => void {
  let part!: Part;
  let stop!: () => void;
  batch(() => {
    const { content, ...rest } = createPart({}, build);
    part = rest;
    container.append(content);
    stop = keepFresh(() => refreshPart(part));
  });
  return () => {
    stop();
    removePart(part);
  };
}
