import { mountCards } from './cards';
import { combatDocs, arenaDocs } from './field';
import { controlsDocs, scoringDocs, startDocs } from './rules';
import type { Catalog } from '../ui/catalog';
import './docs.css';
import './field.css';

// Small line icons keep the index readable even on the shortest landscape screens.
const paths = {
  start:'M12 6Q8 3 2 4v14q6-1 10 2 4-3 10-2V4q-6-1-10 2v14',
  cards:'M8 3h12v16H8zM5 6l-3 14 12 2M14 7l3 4-3 4-3-4z',
  scoring:'M6 3h12v5q0 7-6 7T6 8zM6 5H2q0 6 5 6m11-6h4q0 6-5 6m-5 4v6m-5 0h10',
  combat:'M12 2l8 4v6q0 5-8 10-8-5-8-10V6zM9 12l2 2 4-5',
  arenas:'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17m6-14v17',
  controls:'M8 5h8q4 0 5 6l1 6q0 4-4 1l-3-3H9l-3 3q-4 3-4-1l1-6q1-6 5-6zM8 8v5m-2.5-2.5h5m4-1.5h.1m2.5 3h.1',
  league:'M2 6l5 5 5-8 5 8 5-5-3 12H5zM6 21h12',
};

export function initDocs(getCatalog: () => Catalog, sound: () => void, socialDocs?: () => string) {
  const guide = document.querySelector<HTMLDialogElement>('#guide')!;
  const nav = guide.querySelector('nav')!;
  const page = guide.querySelector('article')!;
  type Section = [keyof typeof paths, string, (mode: Catalog) => string];
  const sections: Section[] = [
    ['start','How to play',startDocs], ['cards','Cards',() => ''], ['scoring','Scoring',scoringDocs],
    ['combat','Combat',combatDocs], ['arenas','Arenas',arenaDocs], ['controls','Controls',controlsDocs],
  ];
  if (socialDocs) sections.push(['league','League',socialDocs]);

  nav.innerHTML = sections.map(([id,label]) => `<button type="button" data-docs="${id}">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[id]}"/></svg>${label}</button>`).join('');
  const buttons = Array.from(nav.querySelectorAll('button'));
  const close = guide.querySelector<HTMLButtonElement>('.docs-close')!;
  close.onclick = () => guide.close();
  guide.addEventListener('click', e => {
    if (e.target !== guide) return;
    const r = guide.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) guide.close();
  });
  guide.addEventListener('close', () => { page.replaceChildren(); sound(); });

  document.addEventListener('click', e => {
    const link = (e.target as Element).closest<HTMLElement>('[data-docs]');
    if (!link) return;
    const section = sections.find(([id]) => id === link.dataset.docs);
    if (!section) return;
    sound();
    const [id, label, render] = section;
    const mode = getCatalog();
    for (const b of buttons) {
      if (b.dataset.docs === id) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    page.innerHTML = `<h2 id="docs-heading">${label}</h2>${render(mode)}`;
    page.scrollTop = 0;
    if (!guide.open) guide.showModal();
    nav.querySelector('[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    if (id === 'cards') mountCards(page,mode,link.dataset.docsCard);
    const anchor = link.dataset.docsAnchor;
    if (anchor) page.querySelector('#' + CSS.escape(anchor))?.scrollIntoView({block:'start'});
  });
}
