import { mountPlacement } from './placement';
import type { Readout } from './readout';
import type { SendInput } from './view';

export function mountHoleControls(panel: HTMLElement, send: SendInput) {
  const section = panel.querySelector<HTMLElement>('.holes')!;
  section.innerHTML = `
    <div class="hole-heading">
      <span id="hole-count" role="status">Black holes</span>
      <button id="focus" title="Focus on a black hole (← previous, → next)" aria-keyshortcuts="ArrowRight" hidden></button>
    </div>
    <div class="spawn-row">
      <label class="motion">
        <select aria-label="Initial motion">
          <option value="orbit">orbit</option>
          <option value="infall">infall</option>
        </select>
      </label>
      <button id="spawn" aria-haspopup="dialog">+ spawn black hole</button>
    </div>
  `;
  const count = section.querySelector('#hole-count')!;
  const focus = section.querySelector<HTMLButtonElement>('#focus')!;
  const mode = section.querySelector('select')!;
  mountPlacement(panel, section.querySelector<HTMLButtonElement>('#spawn')!, mode, send);

  focus.addEventListener('click', () => send({ type: 'cycleFocus', direction: 1 }));
  const markers = new Map<number, HTMLButtonElement>();
  return ({ ids, focusId, mergers, markers: positions }: Readout) => {
    const title =
      'Black holes  ' +
      ids.length +
      (mergers ? '  ·  ' + mergers + (mergers === 1 ? ' merger' : ' mergers') : '');
    if (count.textContent !== title) count.textContent = title;
    if (focus.hidden !== ids.length < 2) focus.hidden = ids.length < 2;
    const label = 'focus #' + focusId + ' ›';
    if (focus.textContent !== label) focus.textContent = label;
    for (const [id, marker] of markers) {
      if (positions.some((m) => m.id === id)) continue;
      marker.remove();
      markers.delete(id);
    }
    for (const { id, x, y, visible } of positions) {
      let marker = markers.get(id);
      if (!marker) {
        marker = document.createElement('button');
        marker.className = 'hole-marker';
        const name = document.createElement('span');
        name.textContent = '#' + id;
        marker.append(name);
        marker.setAttribute('aria-label', 'Focus on black hole ' + id);
        marker.addEventListener('click', () => send({ type: 'focus', id }));
        panel.prepend(marker);
        markers.set(id, marker);
      }
      marker.hidden = !visible || !(x >= 0 && y >= 0 && x <= 1 && y <= 1);
      marker.setAttribute('aria-pressed', String(id === focusId));
      marker.classList.toggle('left', id === focusId || x < 0.5);
      marker.classList.toggle('below', id !== focusId && y > 0.52);
      marker.style.left = x * 100 + '%';
      marker.style.top = y * 100 + '%';
    }
  };
}
