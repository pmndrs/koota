import type { World } from 'koota';
import { bodyActions } from '../../bodies/actions';
import { BODY_COUNT } from '../../bodies/config';
import '../../../../modules/count-control.css';

export function mountControls(world: World, parent: HTMLElement, maxBodies: number) {
  const panel = document.createElement('div');
  panel.className = 'count-control';
  panel.innerHTML = `
    <label for="body-count">Bodies</label>
    <input id="body-count" type="range" min="100" max="${maxBodies}" step="100" />
    <output for="body-count"></output>
  `;

  const input = panel.querySelector('input')!;
  const output = panel.querySelector('output')!;
  input.valueAsNumber = BODY_COUNT;
  output.value = input.valueAsNumber.toLocaleString();

  const { setCount } = bodyActions(world);
  input.addEventListener('input', () => {
    setCount(input.valueAsNumber);
    output.value = input.valueAsNumber.toLocaleString();
  });

  parent.append(panel);
}
