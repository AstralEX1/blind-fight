import { FACT_BIT, patternMask, SCORING, type FactId } from '../sim/carddata';
import { DISPLAY_CARDS } from '../sim/practice-cards';
import { cardLabel } from './card-copy';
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

// Private cards are already picked. Match the owner's active mission against
// every weakness still consistent with the personal hit/miss history.
export function paintRead(el: HTMLElement, m: FlowModel, round: number) {
  const read = m.readFor(round);
  const slot = round < 5 ? 2 : 5;
  const mission = m.picks.get(slot) ?? m.planned.get(slot);
  const link = read && mission && missionFit(read, mission) === 'all'
    ? trigger(patternMask(DISPLAY_CARDS[mission]) & read.commonMask) : '';
  const prev = round - 1;
  const row = m.hints.get(prev);
  const info = m.localRows(prev);
  const sealed = m.ledger.kind === 'chain';
  const canRead = !m.pvp || sealed;
  const reset = round === 4;
  const active = !!read?.tested;
  // The draft preview replaces the rule, never this owner-only clue.
  const clue = el.closest('.bf-draft')?.querySelector<HTMLButtonElement>('.bf-clue');
  if (clue) {
    const hits = row?.state === 'ready' ? row.bits.map(hit => hit ? 'Hit' : 'Miss').join(' · ') : '';
    const state = reset ? 'New weakness' : !row || row.state === 'unavailable' ? 'Unavailable'
      : row.state === 'pending' ? 'Checking…' : hits || 'No KO';
    const action = active ? link || trigger(read.commonMask) || readHeadline(read) : '';
    clue.querySelector('span')!.textContent = [sealed ? 'Your clue' : 'Simulated clue', state, action].filter(Boolean).join(' · ');
    clue.dataset.bfTip = reset ? 'The new weakness starts in round 4. Earlier clues no longer apply.'
      : `Round ${prev}. A hit means your KO matched a rival weakness. A miss rules out those conditions. Open the read for details.`;
  }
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
      if (link && mission) {
        parts.push(`<p class="bf-options">${link} fits both ${cardLabel(DISPLAY_CARDS[mission])} and their weakness.</p>`);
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
    parts.push(`<p class="bf-tk-row">R${prev} · Exposed <b>${cost ? `−${cost}` : `×${info.vuln}`}</b></p>`);
  }
  if (prev >= (m.offline ? 1 : 2) && info.missionTotal !== null) parts.push(`<p class="bf-tk-row">Mission <b>${info.missionTotal}/${info.cap}</b></p>`);
  if (!canRead && parts.length === 1) parts.push('<p class="bf-tk-row">Picks sealed</p>');
  el.classList.toggle('has-read', active);
  const focus = el.contains(document.activeElement);
  el.innerHTML = parts.join('');
  if (focus) el.querySelector<HTMLElement>('.bf-read-toggle')?.focus({preventScroll:true});
}
