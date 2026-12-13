import { cardIcon, cardMarkup, cardName, cardText } from '../flow/cardview';
import { starterIcon } from '../flow/starter-art';
import { traits } from '../flow/kit-draft';
import { cardRule } from '../match-config';
import { FOCUS, POWER } from '../sim/builds';
import { STARTER_PROFILES } from '../sim/starters';
import { pagesFor, type Entry, type Catalog } from '../ui/catalog';

function entryHTML(card: Entry, mode: Catalog): string {
  const { id, category } = card;
  let art: string, type: string, rule: string;
  if (card.category === 'starter') {
    const [normal, boost] = STARTER_PROFILES[card.id];
    type = FOCUS[card.id];
    art = starterIcon(card.id);
    rule = `${traits[card.id]} Base damage ${normal.damage} → <b class="bf-gain">${boost.damage}</b> with a <b class="bf-power">bolt</b>.
      ${normal.cooldown}s → ${boost.cooldown}s between attacks.`;
  } else {
    const family = mode.offline && POWER[id]?.family;
    const trigger = card.tag === 'active' ? '<b class="bf-power">On block</b>' : '<b class="bf-passive">Passive</b>';
    type = category === 'upgrade' ? (family ? family + ' · ' : '') + trigger
      : category === 'curse' ? '<b class="bf-cost">Penalty</b>' : 'Secret';
    art = cardIcon(id);
    rule = cardMarkup(cardRule(cardText(card,mode.offline),mode.kind),category,id);
  }
  return `<li class="docs-card" data-id="${id}"><span class="docs-art" aria-hidden="true">${art}</span>
    <div><h4>${cardName(card)} <small>${type}</small></h4><p>${rule}</p></div></li>`;
}

/** This is the public catalog for the current mode. No draft, player or rival state. */
export function mountCards(root: HTMLElement, mode: Catalog, requested?: string) {
  const pages = pagesFor(mode.offline);
  const total = pages.reduce((n, row) => n + row[4].length, 0);
  root.insertAdjacentHTML('beforeend', `
    <div class="docs-filter"><input type="search" aria-label="Find a card or effect" autocomplete="off"
      placeholder="Find a card or effect" maxlength="60" spellcheck="false">
      <output aria-live="polite"></output></div>
    <div class="docs-groups" role="group" aria-label="Card categories">
      <button type="button" data-group="all">All</button>
      ${pages.map(([kind,name]) => `<button type="button" data-group="${kind}">${name}</button>`).join('')}
    </div>
    ${pages.map(([kind,name,when,hint,cards]) => `
      <section class="docs-cards" data-category="${kind}">
        <h3>${name}<small>${when}</small></h3><p>${hint}</p>
        <ul>${cards.map(c => entryHTML(c,mode)).join('')}</ul>
      </section>`).join('')}
    <p class="docs-empty" hidden>No match. Try another name or effect.</p>`);
  const search = root.querySelector('input')!;
  const groups = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-group]'));
  const sections = Array.from(root.querySelectorAll<HTMLElement>('.docs-cards')).map(el => ({
    el, rows:Array.from(el.querySelectorAll<HTMLElement>('.docs-card')).map(row => ({
      row, text: row.textContent!.toLowerCase(),
    })),
  }));
  const focus = sections.flatMap(group => group.rows).find(({row}) => row.dataset.id === requested)?.row;
  let filter = focus?.closest<HTMLElement>('section')?.dataset.category ?? 'all';
  function refine() {
    const q = search.value.trim().toLowerCase();
    let count = 0;
    for (const b of groups) b.setAttribute('aria-pressed', String(b.dataset.group === filter));
    for (const {el, rows} of sections) {
      const visible = filter === 'all' || filter === el.dataset.category;
      const previous = count;
      for (const {row,text} of rows) {
        row.hidden = !visible || !text.includes(q);
        if (!row.hidden) count++;
      }
      el.hidden = count === previous;
    }
    root.querySelector('output')!.textContent = count === total ? total + ' cards' : count + ' / ' + total;
    root.querySelector<HTMLElement>('.docs-empty')!.hidden = count > 0;
  }
  for (const b of groups) b.onclick = () => {
    filter = b.dataset.group!;
    search.value = '';
    focus?.classList.remove('docs-target');
    refine();
    root.scrollTop = 0;
  };
  search.oninput = () => {
    if (search.value) filter = 'all';
    focus?.classList.remove('docs-target');
    refine();
  };
  search.addEventListener('search',refine);
  refine();
  if (focus) {
    focus.classList.add('docs-target');
    focus.scrollIntoView({block:'nearest'});
  }
}
