import type { Audio } from '../render/audio';
import { reduceShakeEnabled, setReduceShake } from '../render/camera';
import art from './showdown.svg?raw';

// Nothing here opens a session or changes the rules. The title doubles as the settings screen on rematch.
export function initTitle(audio: Audio): void {
  const title = document.querySelector<HTMLElement>('#screen-start')!;
  title.querySelector<HTMLElement>('.showdown')!.innerHTML = art;
  const guide = title.querySelector<HTMLDialogElement>('#guide')!;
  const click = () => audio.play('ui_click', { volume: .22 });
  title.querySelector('#bf-guide')!.addEventListener('click', () => {
    click();
    guide.showModal();
  });
  guide.addEventListener('close', click);
  guide.addEventListener('click', e => { if (e.target === guide) guide.close(); });

  const sfx = title.querySelector<HTMLButtonElement>('#bf-sounds')!;
  const shake = title.querySelector<HTMLButtonElement>('#bf-shake')!;
  const label = (b: HTMLButtonElement, text: string, on: boolean) => {
    b.setAttribute('aria-pressed', String(on));
    b.textContent = text + (on ? ' ON' : ' OFF');
  };
  try { audio.muted = localStorage.getItem('bf.sfx') === 'off'; } catch { /* storage is optional */ }
  label(sfx, 'SFX', !audio.muted);
  sfx.addEventListener('click', () => {
    audio.muted = !audio.muted;
    label(sfx, 'SFX', !audio.muted);
    try { localStorage.setItem('bf.sfx', audio.muted ? 'off' : 'on'); } catch { /* session only */ }
    click();
  });

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const mode = () => {
    const calm = reduceShakeEnabled();
    label(shake, 'SHAKE', !calm);
    document.documentElement.classList.toggle('bf-calm', calm);
    shake.disabled = reduced.matches;
    shake.title = reduced.matches ? 'Reduced motion is on in system settings' : 'Toggle camera shake and big transitions';
  };
  mode();
  reduced.addEventListener('change', mode);
  shake.addEventListener('click', () => {
    setReduceShake(!reduceShakeEnabled());
    mode();
    click();
  });
}
