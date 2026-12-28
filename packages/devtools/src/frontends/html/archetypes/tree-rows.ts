/** Where a row hangs in the tree above it. See `Branch`. The first of a path has none. */
export interface Place {
  levels: boolean[];
  isNext: boolean;
}

interface TreeNode<N> {
  names: string[];
  children: N[];
}

/** A node and all below it side by side, each with everything it adds. */
function flatten<N extends TreeNode<N>>(node: N): N[] {
  const below = node.children.map((child) => ({
    ...child,
    names: [...node.names, ...child.names],
  }));
  return [{ ...node, children: [] }, ...below.flatMap((child) => flatten<N>(child))];
}

/** The rows of a tree. A path goes straight down and steps to the side only where it parts. */
export function listTreeRows<N extends TreeNode<N>>(paths: N[]): { node: N; place: Place | null }[] {
  const items: { node: N; place: Place | null }[] = [];
  const list = (nodes: N[], levels: boolean[]) => {
    const isNext = nodes.length === 1;
    // A fourth step would leave no room for the names.
    const rows = !isNext && levels.length === 2 ? nodes.flatMap((node) => flatten(node)) : nodes;
    rows.forEach((node, i) => {
      const place = { levels: isNext ? levels : [...levels, i < rows.length - 1], isNext };
      items.push({ node, place });
      list(node.children, place.levels);
    });
  };
  for (const node of paths) {
    items.push({ node, place: null });
    list(node.children, []);
  }
  return items;
}
