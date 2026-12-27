/** How much larger an element shows than its own pixels, which are what its styles are in. */
export function getScale(element: HTMLElement): number {
  return element.getBoundingClientRect().width / element.offsetWidth || 1;
}
