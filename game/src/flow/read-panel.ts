import { FACT_BIT, patternMask, SCORING, type FactId } from '../sim/carddata';
import { DISPLAY_CARDS } from '../sim/practice-cards';
import { cardLabel } from './card-copy';
import type { CardView } from './cardview';
import type { FlowModel } from './model';
import { missionFit, type ReadResult, weaknessOffers } from './read';

// Always from the attacker's perspective. These are conditions for a KO, not promised points.
const triggers: Record<FactId, string> = {
  CLOSE:'Up close', MELEE:'Melee', LONG:'Long shot', BLAST:'Blast', WORLD:'Hazard',
  VICTIM_AIR:'Rival airborne', KILLER_AIR:'You airborne', REBOUND:'Ricochet',
  BLOCK:'Within 3s of block', FLAWLESS:'≤35 HP missing',
};

export function trigger(mask: number): string {
  const fact = (Object.keys(triggers) as FactId[]).find(key => (mask & (1 << FACT_BIT[key])) !== 0);
  return fact ? triggers[fact] : '';
}

export function readHeadline(read: ReadResult): string {
  if (read.candidates.length !== 1) return `${read.candidates.length} possible`;
  return cardLabel(DISPLAY_CARDS[read.candidates[0]]);
}

function markLinks(cards: readonly CardView[], read: ReadResult | null): string {
  let first = '';
  for (const card of cards) {
    if (card.category !== 'mission' || !card.id) continue;
    const text = read && missionFit(read, card.id) === 'all'
      ? trigger(patternMask(DISPLAY_CARDS[card.id]) & read.commonMask) : '';
    const top = card.el.querySelector('.cv-top');
    if (!top) continue;
    let mark = top.querySelector<HTMLElement>('.bf-linked');
    if (!text) {
      mark?.remove();
      card.el.removeAttribute('aria-description');
      delete card.el.dataset.link;
      continue;
    }
    if (!mark) {
      mark = document.createElement('span');
      mark.className = 'bf-linked';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = 'LINK';
      top.appendChild(mark);
    }
    first ||= text;
    card.el.dataset.link = text;
    card.el.setAttribute('aria-description', `${text} fits this mission and all remaining rival weaknesses.`);
  }
  return first;
}

// Presentation is ephemeral. No telemetry, server message, local storage or shared effect.
export function paintRead(el: HTMLElement, m: FlowModel, cards: readonly CardView[], round: number) {
  const read = m.readFor(round);
  const link = markLinks(cards, read);
  const prev = round - 1;
  const row = m.hints.get(prev);
  const info = m.localRows(prev);
  const sealed = m.ledger.kind === 'chain';
  const canRead = !m.pvp || sealed;
  const reset = round === 4;
  const active = !!read?.tested;
  const heading = active ? 'RIVAL READ' : !canRead ? 'YOUR BUILD' : reset ? 'NEW READ' : 'WEAKNESS';
  const compact = active ? `READ ${read.candidates.length}/3` : 'HINTS +';
  const text = active ? readHeadline(read)
    : !canRead ? 'No rival clues'
    : reset ? 'New weakness'
    : !prev ? 'Avoid this KO'
    : row?.state === 'pending' ? sealed ? 'Decrypting…' : 'Checking…'
    : row?.state === 'unavailable' ? 'No reading'
    : 'Land a KO';
  const parts = [`<h3 data-short="${compact}">${heading}<span aria-hidden="true">+</span>
    <button class="bf-read-toggle" type="button" aria-expanded="${el.classList.contains('open')}" aria-label="${heading}. ${canRead ? text + '. ' : ''}Toggle details"></button></h3>`];
  if (canRead) {
    const loading = prev && !reset && row?.state === 'pending';
    parts.push(`<p class="bf-read-title">${text}${loading ? ' <i data-waiting class="bf-dot wait"></i>' : ''}</p>`);
    if (active) {
      const action = link || trigger(read.commonMask);
      if (action) parts.push(`<p class="bf-read-trigger">${link ? '<b>LINK</b> ' : ''}${action}</p>`);
      parts.push('<div class="bf-options">' + weaknessOffers(m.match!.pools, round).map(id => {
        const alive = read.candidates.includes(id);
        const card = DISPLAY_CARDS[id];
        const labels = card.pattern!.anyOf.map(fact => triggers[fact]).join(' / ');
        return alive ? `<p>${cardLabel(card)}<small>${labels}</small></p>` : `<p><s>${cardLabel(card)}</s></p>`;
      }).join('') + '</div>');
      if (link) {
        parts.push('<p class="bf-options">One KO can fit both cards.</p>');
        cards.forEach(({id, el:card}, index) => {
          if (id && card.dataset.link && !card.disabled) {
            parts.push(`<button type="button" class="bf-options bf-suggest" data-suggest="${index}">
              <span>${card.dataset.link}</span> Pick ${cardLabel(DISPLAY_CARDS[id])}</button>`);
          }
        });
      }
    } else if (!prev || reset) {
      parts.push('<p class="bf-options">Your KOs give you private clues.</p>');
    }
    if (prev && !reset && row?.state === 'ready' && row.kills) {
      parts.push(`<p class="bf-options">R${prev} · ${row.bits.map(b => b ? 'Hit' : 'Miss').join(' · ')}</p>`);
    }
  }
  if (m.reassigned.has(prev) || m.reassigned.has(round)) {
    parts.push('<p class="bf-tk-row">Late lock · Pick replaced</p>');
  }
  if (prev && info.vuln !== null) {
    const cost = info.vuln * SCORING.vulnHit;
    parts.push(`<p class="bf-tk-row">R${prev} · Exposed <b>${m.offline && cost ? `−${cost}` : `×${info.vuln}`}</b></p>`);
  }
  if (prev >= 2 && info.missionTotal !== null) parts.push(`<p class="bf-tk-row">Mission <b>${info.missionTotal}/${info.cap}</b></p>`);
  if (!canRead && parts.length === 1) parts.push('<p class="bf-tk-row">Picks sealed</p>');
  el.classList.toggle('has-read', active);
  const focus = el.contains(document.activeElement);
  const slot = (document.activeElement as HTMLElement | null)?.dataset.suggest;
  el.innerHTML = parts.join('');
  if (focus) (el.querySelector<HTMLElement>(`[data-suggest="${slot}"]`) ??
    el.querySelector<HTMLElement>('.bf-read-toggle'))?.focus({preventScroll:true});
}
