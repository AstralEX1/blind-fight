const $ = (s, r = document) => r.querySelector(s),
  $$ = (s, r = document) => [...r.querySelectorAll(s)];
const fcolors = ['#ff6577', '#66baff', '#ffda4a'],
  icon =
    '<svg class="coin-icon" aria-hidden="true" viewBox="-21 -18 42 37"><path d="M-17-5-10-13H10L17-5 0 15Z" fill="#ff8235" stroke="#170d31" stroke-width="4" stroke-linejoin="round"/><path fill="#ffde43" d="M-17-5-10-13H10L17-5 0 15Z"/><path fill="#ff8127" d="M-17-5H17L0 15Z"/><path fill="#fff8cb" d="M-17-5-10-13H-3L-7-5ZM-7-5 0-13 7-5Z"/><path fill="#ffeb62" d="M-7-5H7L0 15Z"/><path fill="#ffaf27" d="M0-13H10L7-5Z"/></svg>';
const chapters = [
    ['contracts', 'Zama & contracts', 'M7 7h10v10H7z M3 9h4M3 15h4m10-6h4m-4 6h4M9 3v4m6-4v4M9 17v4m6-4v4M11 11h2v2h-2z'],
    ['receipts', 'Match receipts', 'M5 3h14v18l-4-2-3 2-3-2-4 2V3zM9 8h6m-6 5 2 2 4-4'],
    ['clues', 'Reading clues', 'M2 12Q12 -2 22 12Q12 26 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
    ['chests', 'Chests & drops', 'M3 9L6 4H18L21 9V20H3ZM3 10H21M10 10V14H14V10'],
    ['collection', 'Arsenal & skins', 'M8 4L2 8L5 13L8 11V21H16V11L19 13L22 8L16 4Q12 10 8 4Z'],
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
    <img src="/landing/duel.svg" alt="">
  </div>
  <a class="phoneIntro" href="/docs/controls/phone">
    <svg class="phoneIcon" aria-hidden="true" viewBox="0 0 32 24" width="29" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                <rect x="2" y="3" width="28" height="18" rx="4" />
                <path d="M6 10v4m4-2h6m-3-3v6m9-1h.25m2.75-4h.25" />
              </svg>
    <span><b>Play on your phone</b> <span>Turn it sideways for fights.</span></span>
    <strong>Touch controls →</strong>
  </a>
  <div class="deckTitle"><h2>Secret cards</h2><a href="/docs/cards">All cards →</a></div>
  <p class="deckIntro">Pick a mission, guard your weakness and keep your twist secret until the final score.</p>
  <div class="sampleCards">${cards
    .map((c) => {
      const [pts, effect] = c.rule.split(' · ');
      return `<a href="/docs/cards/${cardSlug(c.id)}" data-kind="${c.type}">
      <div class="sampleHead"><span>${c.type}</span><b>${pts.split(' ')[0]}</b></div>
      <div class="symbol">${c.art}</div>
      <div class="sampleText"><h3>${c.name}</h3><p>${effect}</p></div>
    </a>`;
    })
    .join('')}</div>
  <div class="lessonEnd"><p><strong>One KO, two secrets.</strong> Knock out a rival in midair with Skeet and you get +2. If they picked Clipped Wings, they lose 2.</p><a href="/docs/scoring">Scoring →</a></div>
  ${fightGuide.heading.start()}
  <div class="continue"><a href="/docs/controls">Controls →</a><a href="/docs/arenas">Explore arenas →</a></div>`;
}

function guideLeague() {
  return `<div class="eyebrow">Season 1 · Testnet live</div><h1>Secret League</h1><p class="intro">Pick a faction in secret each day. Rated matches add your points to it. The faction with the most season points pays its best player 600 Gems. The sample week below is an example.</p>
 ${arenaBlock(2, 'guide')}
 ${fightGuide.heading.league()}
 <h2>Where your points go</h2><p>You score <b>14 for Ember</b>, switch to Volt for <b>23</b>, then earn <b>98 more for Ember</b>. Your points stay with the faction you picked that day.</p>
 <div class="math">${['Ember', 'Tide', 'Volt', 'Overall'].map((f, i) => `<div style="--tone:${fcolors[i] || '#a193ef'}">${f}<b>${[112, 0, 23, 135][i]}</b></div>`).join('')}</div>
 <p>Ember is your best faction with <b>112</b> points, so you compete for its prize. All <b>135</b> count toward the overall award.</p>
 <h2>Jackpot breakdown</h2>
 <div class="payout">${[
   ['Volt', '1,220 pts', '600', 2],
   ['Tide', '990 pts', '300', 1],
   ['Ember', '770 pts', '100', 0],
   ['Overall', 'Highest personal total', '250'],
 ]
   .map(
     ([f, n, g, c]) =>
       `<div><b><i style="background:${fcolors[c] || '#a193ef'}"></i>${f}</b><span>${n}</span><strong>${icon}${g}</strong></div>`,
   )
   .join('')}</div>
 <p>Factions rank by season points. Each faction prize goes to that faction’s best player. You count only for the faction where you scored most. Ties split. Pick counts are info only. A faction leader can also win the overall prize. Gems are in-game rewards, not money or a token.</p>
 ${fightGuide.heading.jackpot()}
 ${fold('How do the totals become public?', `<p>After a day closes, <code>revealDay</code> enables decryption. <code>publishDay</code> checks Zama’s proof for three point totals and three pick counts. After day seven, <code>revealPlayers</code> and <code>publishPlayers</code> do the same for player totals by faction. These steps need transactions, so results can appear later.</p>`)}
 ${fold('Which faction can I win for?', `<p>Your strongest faction is the one where you earned the most points. You compete for that faction’s prize. Tied faction scores pool and split their shares. Tied leaders split their prize. A faction with zero points earns no share.</p>`)}
 <h2>Season 1 rewards</h2>
 <p>Every Season 1 participant gets an <b>exclusive NFT skin</b> and a <b>Season 1 player role</b>. These rewards are separate from the Gem ledger and the cosmetic drops stored in your browser.</p>
 <div class="links"><a href="/season-1">See rewards →</a><a href="/history">Check ranked status →</a></div>
 ${fold('How do I check whether a fight counted?', `<p>Season 1 is live on testnet. Ranked play has its own start and end times. Open Recent fights and select Season 1 · Ranked to see the latest matches credited by the league. Each result links to its settlement on Sepolia.</p>`)}
 ${fold('What’s planned for Season 2?', `<p>We’re planning real-money matches on mainnet and new ways to use Season 1 items there. Season 1 runs on testnet with in-game Gems.</p>`)}
 ${fold('Which matches count?', `<p>You get ten rated starts for the season. PLAY uses one: pick today’s faction, then fight the Medium bot. A registered start counts even if you leave. Your match points go to your faction one for one. A loss costs nothing and still adds its points. Play vs friends, Practice and FHE duels stay outside this race.</p>`)}
 ${fold('Where do I see it?', `<p>Tap JACKPOT at the top left of the home screen. The sheet shows the 1,250 Gem jackpot and the season clock, then the 7-day faction board, then Yours: rated starts used, your four sealed point chips and Reveal mine. Each day stays sealed until it ends.</p>`)}
 ${fold('What does the crowd show?', `<p>The fighters illustrate how players can move each day. They aren’t a public roster. The daily reveal shows combined faction scores and pick counts. The figures and scores here are an example.</p>`)}
 ${fold('When do picks become public?', `<p>After each daily window closes, faction totals and pick counts can be published. Individual daily picks aren’t listed. After the season, personal totals by faction become public. Those totals may let others infer a choice.</p>`)}
 <div class="links"><a href="/docs/privacy">What stays private →</a><a href="/docs/scoring">Match scoring →</a></div>`;
}
const extraGuides = {
  clues: `<div class="eyebrow">Mind games</div><h1>Reading clues</h1>
    <p class="intro">In an FHE Duel, your private clue tells you whether a KO hit a weakness. The card’s name stays hidden.</p>
    ${fightGuide.heading.clues()}
    <div class="lesson"><b>1</b><div><h3>Start with the KO</h3><p>Your rival was airborne. You got a hit clue. Both Clipped Wings and Vertigo fit.</p></div></div>
    <div class="lesson"><b>2</b><div><h3>Look for a difference</h3><p>A hazard catches your rival on the ground in the same round. Another hit rules out Clipped Wings.</p></div></div>
    <div class="lesson"><b>3</b><div><h3>Keep the timing in mind</h3><p>In Standard, the second weakness takes over in round four. Older clues describe the first card.</p></div></div>
    <div class="links"><a href="/mind-games">Try the puzzle →</a><a href="/docs/privacy">Privacy & proof →</a></div>`,
  chests: `<div class="eyebrow">Collection</div><h1>Chests &amp; drops</h1>
    <p class="intro">Finish six rounds to earn a chest. Each round win adds another, up to five chests per match.</p>
    <div class="annotated"><img src="/landing/studio/crown.webp" alt="Crown"><div><h3>Inside a chest</h3><p>Each chest holds one clothing item and may include a weapon skin. Your first chest is legendary. Duplicates turn into shards for unlocking items.</p></div></div>
    <h2>Two ways Zama affects a drop</h2>
    ${fightGuide.heading.chests()}
    ${fold('What is stored in a chest?', `<p>The game saves the selected finish and whether it came from the deal or a hit. The chest holds no raw deal seed, card pick or private clue. The game reserves one chest slot for the private hit bonus in a Zama bot match.</p>`)}
    <p>Clothing rolls locally. Practice and room drops are local too. Your collection lives in this browser. Clearing site data resets it.</p>
    <div class="links"><a href="/chests">Open the demo chest →</a><a href="/docs/collection">Arsenal & skins →</a></div>`,
  collection: `<div class="eyebrow">Collection</div><h1>Arsenal &amp; skins</h1>
    <p class="intro">Both players start empty-handed. The arena has a pool of 22 pickups. Your selected skin follows you when your equipment changes.</p>
    <div class="annotated"><img src="/landing/studio/pink.webp" alt="Wizard outfit"><div><h3>Make a look</h3><p>Choose from 110 clothing drops across six slots and 12 weapon skins. Everyone can see your outfit. Cosmetics leave your stats and score unchanged.</p></div></div>
    <h2>Where a legendary skin comes from</h2>
    ${fightGuide.heading.collection()}
    ${fold('Which part is encrypted?', `<p>BlindFightV6 draws an encrypted 32-bit deal. In a bot match, only the human seat can request its private decryption. Bits 0–23 shape secret offers. Bit 28 picks the first finish and bits 29–31 select a possible bonus finish. These choices happen in your browser.</p><p>Opening a chest updates the local collection. It creates no blockchain transfer or NFT. The Season 1 NFT reward is separate.</p>`)}
    <h2>In the game</h2><p>Go to Collection → Chests to open rewards. In Customize, preview locked gear, spend shards or shuffle unlocked pieces. The landing page preview is separate from your inventory.</p>
    <div class="links"><a href="/collection">Try on a look →</a><a href="/docs/chests">Chests & drops →</a></div>`,
};

function privacy() {
  return `<div class="eyebrow">Sepolia · FHE Duel</div><h1>Who sees what?</h1><p class="intro">You both see the knockout. Each of you has a different reason to care about it.</p>
 ${fightGuide.heading.privacy()}
 ${fold('What changes after settlement?', `<p>In a duel, <code>discloseBreakdown</code> grants each player access to their own rows. A player can then opt in to public decryption of their own cards and counters with <code>disclose</code>. A bot’s cards can become public at breakdown, while its score rows are shared with the human player.</p>`)}
 ${fold('Can a rival still guess my choices?', `<p>Yes. Public moves, selected powers and penalties, private hit clues and the final result can narrow the possibilities. In Secret League, the published end-of-season totals can also suggest which faction you picked.</p>`)}
 <div class="links"><a href="/privacy">Compare player views →</a><a href="/history">Recent fights →</a></div><h2>What a receipt verifies</h2><div class="lesson"><b>1</b><div><h3>The browser reports the fight</h3><p>The game describes the knockout, including who was in the air.</p></div></div>
 <div class="lesson"><b>2</b><div><h3>Zama checks the hidden cards</h3><p>Fully homomorphic encryption (FHE) lets the contract calculate points using encrypted picks.</p></div></div>
 <div class="lesson"><b>3</b><div><h3>You can check the result</h3><p>The receipt verifies scoring from the supplied reports. It cannot independently verify the movement or collisions in the browser.</p></div></div>
 <div class="links">${fightGuide.link("receipts","Compare real receipts")}<a href="/docs/league">Season privacy →</a></div>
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
 <div id="cardPrivacy"></div>
 <div class="search"><input type="search" aria-label="Find a card or effect" placeholder="Find a card or effect" maxlength="70"><output id="count"></output></div>
 <div class="facets">${filters.map((x) => `<button aria-pressed="${x === facet}" data-facet="${x}">${x}</button>`).join('')}</div>
 <section id="results"></section>`;
}
function filterCards() {
  const privacy = $('#cardPrivacy');
  const kind = mode + '/' + facet;
  if (privacy.dataset.kind !== kind) {
    privacy.dataset.kind = kind;
    privacy.innerHTML = fightGuide.cards(mode, facet);
    privacy.querySelector('.fheScene')?.classList.add('fheSeen');
  }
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
          `<div class="result" data-kind="${c.type}"><span class="mark">${c.art}</span><div><small>${c.type}<span class="fheCardType">${fightGuide.cardLabel(c.type, mode)}</span></small><h3>${c.name}</h3><p>${c.rule}</p>${c.id === 'mis_skeet' || c.id === 'vul_clipped_wings' ? '<p class="hint">Midair means at least 0.25 seconds off the ground. Wall slides don’t count.</p>' : ''}</div></div>`,
      )
      .join('') ||
    '<p>No matches. Try another effect or <button class="textLink" data-facet="All">clear all filters</button>.</p>';
}
function scoring() {
  let raw = guideData[mode].scoring.replace(/<h2.*?<\/h2>/, '');
  if (mode === 'standard') {
    raw = raw.replace('Your weakness costs <b class="bf-cost">2 points</b>.', 'In BlindFightV6, a KO that hits your weakness gives your rival <b>2 points</b> before twists.')
      .replace('one hit on your weakness, before any twist.', 'one hit on your rival’s weakness, before any twist.')
      .replace('− 2 = <b class="bf-score">14 points', '+ 2 = <b class="bf-score">18 points');
  }
  const sum = raw.match(/<section><h3>Worked example[\s\S]*?<\/section>/)?.[0] || '';
  return `<div class="eyebrow">Match rules</div><div class="row"><h1>Scoring</h1>${modeBar()}</div><p class="intro">Each round win earns 4 points. Your secret cards can change the result.</p>
 ${fightGuide.heading.scoring(mode)}
 ${mode==='standard'?fold('How does the encrypted score work?', `<p>BlindFightV6 checks each reported KO against the mission and weakness conditions with encrypted bit comparisons. Multiple matching conditions on a single card still count once.</p><p>At the end, <code>finalize</code> adds round points, paid hits on the rival’s weakness, mission points and twist bonuses. A −2 weakness icon describes a swing in your rival’s favor. The contract credits those points to the rival. The public verdict does not expose both totals.</p>${fightGuide.link('cards/jackpot','Try an encrypted coin flip')}`):''}
 <div class="sum">${sum}</div>${raw.replace(sum, '')}<div class="links"><a href="/docs/league">Where do season points go? →</a></div>`;
}
let teardown;
function showChapter(id) {
  teardown?.();
  teardown = undefined;
  paper.dataset.page = chapter;
  paper.innerHTML =
    (chapter === 'contracts' && fightGuide.contracts()) ||
    (chapter === 'receipts' && fightGuide.receipts()) ||
    extraGuides[chapter] ||
    (chapter === 'league'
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
                ));
  if (chapter === 'arenas') $('details', paper).open = true;
  if (chapter === 'controls') setupControls(id);
  if (chapter === 'arenas' || chapter === 'controls') paper.insertAdjacentHTML('beforeend', fightGuide.compact(chapter));
  const stopArena = chapter === 'league' ? mountArena($('.arenaBlock', paper)) : undefined;
  if (chapter === 'cards') {
    $('input', paper).value = query;
    filterCards();
  }
  const stopGuide = fightGuide.bind(paper);
  teardown = () => {
    stopArena?.();
    stopGuide();
  };
}
function setupControls(device) {
  const layouts = $$('section', paper);
  const touch = layouts.find((layout) => !$('kbd', layout));
  if (touch) {
    $('h3', touch).textContent = 'Phone';
    $('dl', touch).insertAdjacentHTML('beforebegin', `
      <div class="phoneGuide">
        <div>
          <h2>Play on your phone</h2>
          <p>Open the game in your browser and turn your phone sideways before the fight.</p>
          <a href="https://blindfight.xyz/play/" target="_blank" rel="noopener">Open game ↗</a>
        </div>
        <figure class="scanPlay">
          <img src="/landing/play-qr.svg" alt="QR code for blindfight.xyz/play/" width="148" height="148" />
          <figcaption>Scan to play</figcaption>
        </figure>
      </div>
      <figure class="phoneFrame">
        <img src="/landing/touch-play.jpg" width="844" height="390" alt="Practice in landscape with a movement stick on the left and Block, Jump and Aim on the right." />
      </figure>`);
  }
  const picker = document.createElement('div');
  picker.className = 'modes inputToggle';
  picker.setAttribute('role', 'group');
  picker.setAttribute('aria-label', 'Input device');
  function selectDevice(index) {
    layouts.forEach((el, j) => {
      el.hidden = index !== j;
      buttons[j].setAttribute('aria-pressed', String(index === j));
    });
  }
  const buttons = layouts.map((layout, i) => {
    const title = $('h3', layout);
    const button = document.createElement('button');
    button.textContent = title.textContent;
    button.onclick = () => {
      selectDevice(i);
      const path = layout === touch ? 'phone' : 'keyboard';
      history.replaceState(history.state, '', '/docs/controls/' + path + location.search);
    };
    title.classList.add('visuallyHidden');
    picker.append(button);
    return button;
  });
  layouts[0].before(picker);
  const wantTouch = device === 'phone' || (device !== 'keyboard' && matchMedia('(pointer: coarse)').matches);
  const index = layouts.findIndex((layout) => (layout === touch) === wantTouch);
  selectDevice(Math.max(index, 0));
}
function docsNav() {
  const positions = [
    'start',
    'controls',
    'scoring',
    'clues',
    'contracts',
    'receipts',
    'privacy',
    'cards',
    'arenas',
    'chests',
    'collection',
    'league',
  ];
  const headings = { start: 'Basics', contracts: 'On Sepolia', cards: 'Reference', league: 'Competition' };
  const ordered = positions.map((key) => chapters.find(([id]) => id === key));
  $('#chapters').innerHTML = ordered
    .map(
      ([id, n, p]) =>
        `${headings[id] ? `<div class="navGroup">${headings[id]}</div>` : ''}<a ${id === chapter ? 'aria-current="page"' : ''} href="${chapterPath(id)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg><span>${n}</span></a>`,
    )
    .join('');
  const box = $('#chapterChoice');
  box.innerHTML = ordered.map(([id, n]) => '<option value="' + id + '">' + n + '</option>').join('');
  box.value = chapter;
  box.onchange = () => openChapter(chapterPath(box.value));
}
paper.oninput = (e) => {
  if (e.target.matches('input')) {
    clearCardPath();
    query = e.target.value;
    filterCards();
  }
};
paper.onclick = (e) => {
  let action = e.target.closest('[data-facet],[data-mode]');
  if (!action) return;
  clearCardPath();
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

function chapterPath(name) {
  return name === 'start' ? '/docs' : '/docs/' + name;
}
function cardSlug(id) {
  return id.replace(/^[a-z]+_/, '').replaceAll('_', '-');
}
function clearCardPath() {
  if (location.pathname.startsWith('/docs/cards/'))
    history.replaceState(history.state, '', '/docs/cards' + location.search);
}
function onRoute() {
  // A redirect from docs.html retains its original fragment in the browser.
  const legacy = /^#docs(?:\/|$)/.test(location.hash);
  const [, section, detail] = (legacy ? location.hash.slice(1) : location.pathname.slice(1)).split('/');
  chapter = chapters.some(([key]) => key === section) ? section : 'start';
  let path = chapterPath(chapter);
  let id;
  if (chapter === 'controls' && (detail === 'phone' || detail === 'keyboard')) {
    id = detail;
    path += '/' + id;
  } else if (chapter === 'cards' && detail) {
    const matches = (card) => card.id === detail || cardSlug(card.id) === detail;
    const standard = guideData.standard.cards.find(matches);
    const card = standard || guideData.practice.cards.find(matches);
    if (card) {
      mode = standard ? 'standard' : 'practice';
      id = card.id;
      path += '/' + cardSlug(id);
    }
  }
  if (legacy || location.pathname !== path) history.replaceState(history.state, '', path + location.search);
  query = '';
  facet = 'All';
  showChapter(id);
  docsNav();
  document.title = chapters.find((x) => x[0] === chapter)[1] + ' · BLIND FIGHT Docs';
  if (document.activeElement === document.body) paper.focus({ preventScroll: true });
  scrollTo(0, 0);
}
function openChapter(path) {
  if (location.pathname !== path) history.pushState(null, '', path);
  onRoute();
}
document.addEventListener('click', (event) => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const link = event.target.closest('a[href]');
  if (!link || link.target || link.hasAttribute('download') || link.origin !== location.origin) return;
  if (!/^\/docs(?:\/|$)/.test(link.pathname) || link.search || link.hash) return;
  event.preventDefault();
  openChapter(link.pathname);
});
window.addEventListener('popstate', onRoute);
window.addEventListener('hashchange', () => {
  if (/^#docs(?:\/|$)/.test(location.hash)) onRoute();
});
onRoute();
