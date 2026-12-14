const $ = (s, r = document) => r.querySelector(s),
  $$ = (s, r = document) => [...r.querySelectorAll(s)];
const fcolors = ['#ff6577', '#66baff', '#ffda4a'],
  icon =
    '<svg class="coin-icon" aria-hidden="true" viewBox="-21 -18 42 37"><path d="M-17-5-10-13H10L17-5 0 15Z" fill="#ff8235" stroke="#170d31" stroke-width="4" stroke-linejoin="round"/><path fill="#ffde43" d="M-17-5-10-13H10L17-5 0 15Z"/><path fill="#ff8127" d="M-17-5H17L0 15Z"/><path fill="#fff8cb" d="M-17-5-10-13H-3L-7-5ZM-7-5 0-13 7-5Z"/><path fill="#ffeb62" d="M-7-5H7L0 15Z"/><path fill="#ffaf27" d="M0-13H10L7-5Z"/></svg>',
  media = { back: './landing/back.png' };
const chapters = [
    ['start', 'First match', 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15'],
    ['cards', 'Cards', 'M8 3h12v16H8zM5 6l-3 14 12 2M14 7l3 4-3 4-3-4z'],
    ['scoring', 'Scoring', 'M6 3h12v5q0 7-6 7T6 8zM6 5H2q0 6 5 6m11-6h4q0 6-5 6m-5 4v6m-5 0h10'],
    [
      'controls',
      'Controls',
      'M8 5h8q4 0 5 6l1 6q0 4-4 1l-3-3H9l-3 3q-4 3-4-1l1-6q1-6 5-6zM8 9v5m-2.5-2.5h5m5-1h.1m2 2h.1',
    ],
    ['arenas', 'Arenas', 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17m6-14v17'],
    ['league', 'Secret League', 'M2 6l5 5 5-8 5 8 5-5-3 12H5zM6 21h12'],
    ['privacy', 'Privacy & proof', 'M4 10h16v11H4z M7 10V7a5 5 0 0 1 10 0v3 M12 14v3'],
  ],
  paper = $('#paper');
let mode = 'standard',
  chapter = 'start',
  query = '',
  facet = 'All';
const fold = (name, body, open = false) =>
  `<details ${open ? 'open' : ''}><summary>${name}</summary>${body}</details>`;
function modeBar() {
  return `<div class="modes" aria-label="Game mode"><button data-mode="standard" aria-pressed="${mode === 'standard'}">Standard</button><button data-mode="practice" aria-pressed="${mode === 'practice'}">Practice</button></div>`;
}
function intro() {
  const cards = ['mis_skeet', 'vul_clipped_wings', 'int_comeback'].map((id) =>
    guideData.standard.cards.find((c) => c.id === id),
  );
  return `<div class="matchIntro">
    <div><span>1v1 &nbsp; / &nbsp; 6 rounds</span>
      <h1>Your first match</h1>
      <p>Win two fights to take a round for <strong>+4 points</strong>. The highest score after six rounds wins.</p>
    </div>
    <img src="./landing/duel.svg" alt="">
  </div>
  <div class="deckTitle"><h2>Secret cards</h2><a href="#docs/cards">All cards →</a></div>
  <p class="deckIntro">Pick a mission, guard your weakness and keep your twist secret until the final score.</p>
  <div class="sampleCards">${cards
    .map((c) => {
      const [pts, effect] = c.rule.split(' · ');
      return `<a href="#docs/cards/${c.id}" data-kind="${c.type}">
      <div class="sampleHead"><span>${c.type}</span><b>${pts.split(' ')[0]}</b></div>
      <div class="symbol">${c.art}</div>
      <div class="sampleText"><h3>${c.name}</h3><p>${effect}</p></div>
    </a>`;
    })
    .join('')}</div>
  <div class="lessonEnd"><p><strong>One KO, two secrets.</strong> Knock out a rival in midair with Skeet and you get +2. If they picked Clipped Wings, they lose 2.</p><a href="#docs/scoring">Scoring →</a></div>
  <div class="continue"><a href="#docs/controls">Controls →</a><a href="#docs/arenas">Explore arenas →</a></div>`;
}

function guideLeague() {
  return `<div class="eyebrow">Trailer preview</div><h1>Secret League</h1><p class="intro">Pick a faction in secret each day. In the trailer, the leader of the lowest-scoring faction takes 600 Gems.</p>
 ${arenaBlock(2, 'guide')}
 <h2>Where your points go</h2><p>You score <b>14 for Red</b>, switch to Yellow for <b>23</b>, then earn <b>98 more for Red</b>. Your points stay with the faction you picked that day.</p>
 <div class="math">${['Red', 'Blue', 'Yellow', 'Overall'].map((f, i) => `<div style="--tone:${fcolors[i] || '#a193ef'}">${f}<b>${[112, 0, 23, 135][i]}</b></div>`).join('')}</div>
 <p>Red is your best faction with <b>112</b> points, so you compete for its prize. All <b>135</b> count toward the overall award.</p>
 <h2>Jackpot breakdown</h2>
 <div class="payout">${[
   ['Red', '770 pts', '600'],
   ['Blue', '990 pts', '300'],
   ['Yellow', '1,220 pts', '100'],
   ['Overall', 'Highest personal total', '250'],
 ]
   .map(
     ([f, n, g], i) =>
       `<div><b><i style="background:${fcolors[i] || '#a193ef'}"></i>${f}</b><span>${n}</span><strong>${icon}${g}</strong></div>`,
   )
   .join('')}</div>
 <p>A faction leader can also win the overall prize. Gems are in-game rewards.</p>
 ${fold('Is this a live season?', `<p>This is the trailer’s example. The season is still in development. The current test version awards 600 Gems to the highest-scoring faction’s leader. Both versions rank factions by total points.</p>`)}
 ${fold('Which matches count?', `<p>In this season proposal, you get ten rated starts against a Medium bot across the entire week. A registered start counts even if you leave. A completed loss can still add points. Practice and friend duels stay outside this race.</p>`)}
 ${fold('What does the crowd show?', `<p>The fighters illustrate how players can move each day. They aren’t a public roster. The daily reveal shows combined faction scores and pick counts. The figures and scores here are an example.</p>`)}
 ${fold('When do picks become public?', `<p>After each daily window closes, faction totals and pick counts can be published. Individual daily picks aren’t listed. After the season, personal totals by faction become public. Those totals may let others infer a choice.</p>`)}
 <div class="links"><a href="#docs/privacy">What stays private →</a><a href="#docs/scoring">Match scoring →</a></div>`;
}
function privacy() {
  return `<div class="eyebrow">Sepolia · FHE Duel</div><h1>Who sees what?</h1><p class="intro">You both see the knockout. Each of you has a different reason to care about it.</p>
 <div class="annotated"><img src="${media.back}" alt="A sealed card"><div><h3>What your rival can see</h3><p>Your moves, public powers and public penalties are visible. Your mission, weakness and twist stay hidden. Clues can still give your plan away.</p></div></div>
 <h2>What a receipt verifies</h2><div class="lesson"><b>1</b><div><h3>The browser reports the fight</h3><p>The game describes the knockout, including who was in the air.</p></div></div>
 <div class="lesson"><b>2</b><div><h3>Zama checks the hidden cards</h3><p>Fully homomorphic encryption (FHE) lets the contract calculate points using encrypted picks.</p></div></div>
 <div class="lesson"><b>3</b><div><h3>You can check the result</h3><p>The receipt verifies scoring from the supplied reports. It cannot independently verify the movement or collisions in the browser.</p></div></div>
 <div class="links"><a target="_blank" rel="noopener" href="https://blindfight.xyz/?duel=10">Inspect match #10 ↗</a><a href="#docs/league">Season privacy →</a></div>
 ${fold('What changes in Practice?', `<p>Practice calculates scores on your device. Regular room matches use simulated scoring. A Sepolia bot match or an FHE Duel uses encrypted scoring.</p>`)}`;
}
function library(id) {
  if (id && !guideData[mode].cards.some((c) => c.id === id)) mode = 'standard';
  const cards = guideData[mode].cards,
    filters = ['All', ...new Set(cards.map((c) => c.type))];
  const target = cards.find((c) => c.id === id);
  if (target) {
    facet = target.type;
    query = target.name;
  }
  return `<div class="eyebrow">Reference</div><div class="row"><h1>Cards</h1>${modeBar()}</div>
 <div class="search"><input type="search" aria-label="Find a card or effect" placeholder="Find a card or effect" maxlength="70"><output id="count"></output></div>
 <div class="facets">${filters.map((x) => `<button aria-pressed="${x === facet}" data-facet="${x}">${x}</button>`).join('')}</div>
 <section id="results"></section>`;
}
function filterCards() {
  const cards = guideData[mode].cards,
    list = cards.filter(
      (c) =>
        (facet === 'All' || c.type === facet) &&
        [c.name, c.type, c.rule].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    );
  $('#count').textContent = list.length + ' / ' + cards.length;
  $('#results').innerHTML =
    list
      .map(
        (c) =>
          `<div class="result" data-kind="${c.type}"><span class="mark">${c.art}</span><div><small>${c.type}</small><h3>${c.name}</h3><p>${c.rule}</p>${c.id === 'mis_skeet' || c.id === 'vul_clipped_wings' ? '<p class="hint">Midair means at least 0.25 seconds off the ground. Wall slides don’t count.</p>' : ''}</div></div>`,
      )
      .join('') ||
    '<p>No matches. Try another effect or <button class="textLink" data-facet="All">clear all filters</button>.</p>';
}
function scoring() {
  let raw = guideData[mode].scoring.replace(/<h2.*?<\/h2>/, '');
  const sum = raw.match(/<section><h3>Worked example[\s\S]*?<\/section>/)?.[0] || '';
  return `<div class="eyebrow">Match rules</div><div class="row"><h1>Scoring</h1>${modeBar()}</div><p class="intro">Each round win earns 4 points. Your secret cards can change the result.</p>
 <div class="sum">${sum}</div>${raw.replace(sum, '')}<div class="links"><a href="#docs/league">Where do season points go? →</a></div>`;
}
let teardown;
function showChapter(id) {
  teardown?.();
  teardown = undefined;
  paper.dataset.page = chapter;
  paper.innerHTML =
    chapter === 'league'
      ? guideLeague()
      : chapter === 'privacy'
        ? privacy()
        : chapter === 'start'
          ? intro()
          : chapter === 'cards'
            ? library(id)
            : chapter === 'scoring'
              ? scoring()
              : guideData.standard[chapter].replace(
                  /<h2 .*?>(.*?)<\/h2>/,
                  '<div class="eyebrow">Reference</div><h1>$1</h1>',
                );
  if (chapter === 'arenas') $('details', paper).open = true;
  if (chapter === 'controls') setupControls();
  if (chapter === 'league') teardown = mountArena($('.arenaBlock', paper));
  if (chapter === 'cards') {
    $('input', paper).value = query;
    filterCards();
  }
}
function setupControls() {
  const layouts = $$('section', paper);
  const picker = document.createElement('div');
  picker.className = 'modes inputToggle';
  picker.setAttribute('role', 'group');
  picker.setAttribute('aria-label', 'Input device');
  const buttons = layouts.map((layout, i) => {
    const title = $('h3', layout);
    const button = document.createElement('button');
    button.textContent = title.textContent;
    button.onclick = () => {
      layouts.forEach((el, j) => {
        el.hidden = i !== j;
        buttons[j].setAttribute('aria-pressed', String(i === j));
      });
    };
    title.classList.add('visuallyHidden');
    picker.append(button);
    return button;
  });
  layouts[0].before(picker);
  buttons[matchMedia('(pointer:coarse)').matches ? buttons.length - 1 : 0].click();
}
function docsNav() {
  const positions = ['start', 'controls', 'scoring', 'cards', 'arenas', 'league', 'privacy'];
  const headings = { start: 'Basics', cards: 'Reference', league: 'Competition' };
  const ordered = positions.map((key) => chapters.find(([id]) => id === key));
  $('#chapters').innerHTML = ordered
    .map(
      ([id, n, p]) =>
        `${headings[id] ? `<div class="navGroup">${headings[id]}</div>` : ''}<a ${id === chapter ? 'aria-current="page"' : ''} href="#docs/${id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg><span>${n}</span></a>`,
    )
    .join('');
  const box = $('#chapterChoice');
  box.innerHTML = ordered.map(([id, n]) => '<option value="' + id + '">' + n + '</option>').join('');
  box.value = chapter;
  box.onchange = () => (location.hash = 'docs/' + box.value);
}
paper.oninput = (e) => {
  if (e.target.matches('input')) {
    query = e.target.value;
    filterCards();
  }
};
paper.onclick = (e) => {
  let action = e.target.closest('[data-facet],[data-mode]');
  if (!action) return;
  if (action.dataset.mode) {
    mode = action.dataset.mode;
    facet = 'All';
    query = '';
    showChapter();
    return;
  }
  facet = action.dataset.facet;
  query = '';
  $('input', paper).value = '';
  $$('[data-facet]', paper).forEach((b) => b.setAttribute('aria-pressed', b.dataset.facet === facet));
  filterCards();
};

function onRoute() {
  const [, section, id] = location.hash.slice(1).split('/');
  chapter = chapters.some((x) => x[0] === section) ? section : 'start';
  query = '';
  facet = 'All';
  showChapter(id);
  docsNav();
  document.title = chapters.find((x) => x[0] === chapter)[1] + ' · BLIND FIGHT Docs';
  if (document.activeElement === document.body && location.hash) paper.focus({ preventScroll: true });
  scrollTo(0, 0);
}
window.addEventListener('hashchange', onRoute);
onRoute();
