import { LIVE_BATTLE_TIMEOUT_S } from '../match-config';
import { SCORING as S } from '../sim/carddata';
import { cardIcon } from '../flow/cardview';
import type { Catalog } from '../ui/catalog';

export function startDocs({offline}: Catalog): string {
  const terms = `<details id="guide-terms">
    <summary>Which KOs count?</summary>
    <dl>
      <dt>Close range</dt><dd>Within one fighter’s height at the KO.</dd>
      <dt>Long shot</dt><dd>A ranged hit from at least 3 tiles away, measured at the KO.</dd>
      <dt>Midair</dt><dd>At least 0.25s off the ground. Wall slides don’t count.</dd>
      <dt>After blocking</dt><dd>During a block or within 3s of it. You don’t have to reflect a shot.</dd>
      <dt>Ricochet</dt><dd>Bounced and reflected shots count as ricochets.</dd>
      <dt>Hazard</dt><dd>You hit your rival within 3s before the arena finished them. Hazard KOs never count as close range or long shots.</dd>
      <dt>Self-out</dt><dd>The other player wins the fight. Neither player triggers a secret card.</dd>
      <dt>Missing HP</dt><dd>Max HP minus current HP. At 110 max HP, missing at most 35 means 75 HP or more.</dd>
    </dl></details>`;
  const step = (id: string, title: string, copy: string) => `<li><span aria-hidden="true">${cardIcon(id)}</span>
    <div><h3>${title}</h3>${copy}</div></li>`;
  return `<p class="docs-lead">Highest score after <strong>${S.rounds} rounds</strong> wins.</p>
    <ol class="docs-steps">
      ${step('vul_glass_jaw','Hide your weakness',`<p id="guide-weakness">${offline
        ? 'Pick a starter, then a weakness. Each matching KO <b class="bf-cost">costs you ' + S.vulnHit + ' points</b>.'
        : 'Choose a KO to avoid. Each matching KO gives your rival <b class="bf-cost">+' + S.vulnHit + ' points</b>.'}</p>`)}
      ${step('mis_skeet','Chase your mission',`<p>Each matching KO earns <b class="bf-score">+${S.missionKill} points</b>. Both missions share a limit of ${S.missionCap} KOs.</p>`)}
      ${step('upg_shockwave','Win the round',`<p>Win two fights for <b class="bf-score">+${S.roundWin} points</b>. Stack powers, then play a secret twist in round 6.</p>`)}
    </ol>
    <section><h3>Card colors</h3><div class="docs-key">
      <b class="bf-gain">+ Stat</b><b class="bf-passive">Passive / condition</b><b class="bf-power">Active / boost</b>
      <b class="bf-cost">− Penalty</b><b class="bf-score">★ Points</b>
    </div></section>
    ${terms}
    <details><summary>What do rivals see?</summary>
      <p>Powers and penalties are public. Your weakness, mission and final twist stay hidden. Hints after a fight can help you guess what matched.</p>
      <p>Local bot scores stay in this browser. Room matches use server reports and simulated scoring. In a Sepolia bot match, your browser reports the fights and the contract scores encrypted picks. The public receipt verifies the outcome, not the combat.</p>
    </details>
    ${offline || document.querySelector('#practice-pause[open]') ? '' : '<a id="guide-kits" href="?practice=1&amp;lat=0&amp;nolf">Try starter kits in solo practice ↗</a>'}
    ${document.querySelector<HTMLTemplateElement>('#docs-credits')!.innerHTML}`;
}

export function scoringDocs({offline}: Catalog): string {
  const schedule = [
    ['Weakness', 'Choose the KO you want to avoid.'],
    ['Mission', 'Choose how to earn secret points.'],
    ['Power', 'Add a public ability. Both rivals can pick the same one.'],
    ['New weakness', 'Replace your weakness. Then give your rival a ' + (offline ? 'debuff' : 'curse') + ' and receive theirs.'],
    ['New mission', 'Replace your mission, then add a second power.'],
    ['Twist', 'Pick a hidden rule that can change the final score.'],
  ];
  return `<section><h3>Round by round</h3>
    <ol class="docs-rounds">${schedule.map(([name, text]) => `<li><b>${name}</b> ${text}</li>`).join('')}</ol>
    <p>New cards apply from that round onward. Earlier matches still count. Public effects last through round 6.</p></section>
    <section><h3>Counting points</h3>
      <p>First to win two fights takes the round for <b class="bf-score">+${S.roundWin} points</b>. Against a bot, most HP wins after ${LIVE_BATTLE_TIMEOUT_S}s. Equal HP means a replay.</p>
      <p>A single KO can match both a mission and a weakness. Matching several conditions on one card only counts once.</p>
      <p>${offline ? 'Each hit on your weakness costs you' : 'Each hit on your rival’s weakness earns you'} <b class="${offline ? 'bf-cost' : 'bf-score'}">${offline ? '−' : '+'}${S.vulnHit} points</b>. Missions pay <b class="bf-score">+${S.missionKill}</b> each for the first ${S.missionCap} matching KOs across both picks.</p>
      <p>In a points tie, more round wins take the match. If rounds are tied too, the winner of round 6 wins.</p></section>
    <section><h3>Worked example</h3>
      <p>Three round wins, two mission KOs and ${offline ? 'one hit on your weakness' : 'one hit on their weakness'}, before any twist.</p>
      <p class="docs-sum">3 × ${S.roundWin} + 2 × ${S.missionKill} ${offline ? '−' : '+'} ${S.vulnHit} = <b class="bf-score">${3*S.roundWin + 2*S.missionKill + (offline ? -1 : 1)*S.vulnHit} points</b></p></section>
    <section><h3>When twists overlap</h3>
      <p>Insurance cancels one weakness charge before Bounty adds ${S.bountyBonus} point to each remaining charge. Clean Sheet still checks every hit.</p>
      <p>Sabotage drops the rival’s mission limit to ${S.missionCapSabotaged}. All In doubles the points from counted mission KOs if a mission matches in round 6. Otherwise the rival earns <b class="bf-score">+${S.allInFail}</b>.</p>
      <p>The limit only affects points. A final-round match can still trigger All In${offline ? ' or Double Match' : ''} after you reach the limit.</p></section>`;
}

export function controlsDocs(): string {
  const keys = [
    ['A D', 'Move left or right'], ['W / Space','Jump or climb'], ['S','Duck or drop through a platform'],
    ['Mouse','Aim'], ['Left click','Attack'], ['Shift / E / F','Block or use an active skill'],
    ['Right click','Block'], ['1 – 4 / Arrows','Select a card'], ['Enter','Lock in'], ['Esc / P','Pause a local bot fight'],
  ];
  const keyboard = `<section><h3>Keyboard &amp; mouse</h3><dl class="docs-input">${keys.map(([key, text]) => `<dt><kbd>${key}</kbd></dt><dd>${text}</dd>`).join('')}</dl></section>`;
  const touch = `<section><h3>Touch</h3><dl><dt>Left stick</dt><dd>Move. Push up to jump or down to drop.</dd>
    <dt>Right stick</dt><dd>Drag to aim and attack.</dd><dt>Jump</dt><dd>Tap again in midair or near a wall.</dd>
    <dt>Block</dt><dd>Defend and trigger active skills.</dd><dt>Draft</dt><dd>Tap to select, then tap Lock In.</dd></dl></section>`;
  return (document.body.classList.contains('touch') ? touch+keyboard : keyboard+touch) +
    '<p>Tap a card in your build to inspect its effect. The pause button is available during local bot fights.</p>';
}
