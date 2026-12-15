// Public guide only. Examples never sign messages, read a player's state, or submit a transaction.
const fightGuide = (() => {
  const explorer = 'https://sepolia.etherscan.io/';
  const external = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`;
  const glossary = (title, content) => `<details><summary>${title}</summary>${content}</details>`;
  const lock =
    '<path d="M35 46V33a15 15 0 1 1 30 0v13" fill="none" stroke="#fff4b6" stroke-width="9"/><rect x="23" y="43" width="54" height="40" rx="9" fill="#ffcc33"/><path d="M25 51h50" stroke="#fff1a1" stroke-width="4"/><path d="M46 73l1-8a6 6 0 1 1 6 0l1 8z" fill="#251445" stroke="none"/>';
  const drawings = {
    seal: lock,
    coin: '<ellipse cx="50" cy="53" rx="41" ry="43" fill="#ec8f22"/><circle cx="50" cy="47" r="41" fill="#ffe455"/><circle cx="50" cy="47" r="31" stroke="#f19a27" fill="#ffbc2c"/><path fill="#fff1a6" d="m50 22 7 16 18 1-14 13 5 17-16-9-16 9 5-17-14-13 18-1z" stroke-width="3"/>',

    chip: `<path d="M25 7v86m17-86v86M58 7v86M75 7v86M7 25h86M7 42h86M7 58h86M7 75h86" stroke="#c6b7ff" stroke-width="7"/><rect x="13" y="13" width="74" height="74" rx="12" fill="#765cdf"/><rect x="20" y="20" width="60" height="60" rx="9" fill="#261a53" stroke="#ae9cff" stroke-width="2"/><g transform="translate(9 7) scale(.82)">${lock}</g>`,
    receipt:
      '<path d="M18 8h64v83l-11-6-10 6-11-6-11 6-10-6-11 6Z" fill="#fff4cd"/><path d="M30 23h40M30 34h22" stroke="#7e69bc" stroke-width="6"/><circle cx="62" cy="64" r="25" fill="#3ae4b4"/><path d="m49 64 9 9 16-19" stroke-width="7" fill="none"/>',
    league:
      '<path d="M13 20h74l-7 51-30 17-30-17Z" fill="#428efc"/><path d="m38 23 12 65 30-17 7-51" fill="#ff516f"/><path d="M28 21h44l-5 43-17 13-17-13Z" fill="#ffc72b"/><path d="m50 29 6 11 11 2-9 9 2 11-10-5-10 5 2-11-9-9 11-2z" fill="#fff5c6" stroke-width="3"/><rect x="4" y="12" width="92" height="11" rx="5" fill="#ffdf70"/>',
    gem: '<path d="m6 36 17-22h54l17 22-44 55Z" fill="#ff9d18"/><path d="M7 36 23 14h54l16 22Z" fill="#ffd934"/><path d="m28 37 22-22 22 22-22 51Z" fill="#fff496" stroke="none"/><path d="M29 37h42L50 86Z" fill="#ffde34" stroke="none"/><path d="m23 1 4 19 17 5-17 4-4 19-5-19-17-4 17-5z" stroke="none" fill="#fffde3"/>',
    eye: '<path d="M4 50Q49-13 96 50 49 113 4 50Z" fill="#fff8d5"/><circle cx="50" cy="50" r="24" fill="#765ee5"/><circle cx="50" cy="50" r="12" fill="#181134"/><path d="m61 24 3 9 9 3-9 4-3 9-4-9-9-4 9-3z" fill="white" stroke="none"/>',
    local:
      '<rect x="9" y="11" width="82" height="65" rx="10" fill="#f4ebff"/><rect x="16" y="18" width="68" height="50" rx="5" fill="#5f45c2" stroke-width="3"/><path d="m40 30 23 13-23 13Z" fill="#ffdc42" stroke-width="3"/><path d="M3 79h94l-9 10H12Z" fill="#ccbfff"/>',
    server:
      '<g fill="#8b74ec"><rect x="11" y="10" width="78" height="27" rx="8"/><rect x="11" y="37" width="78" height="27" rx="8"/><rect x="11" y="64" width="78" height="27" rx="8"/></g><path d="M46 24h30M46 51h30M46 78h30" stroke="#321d65" stroke-width="6"/><g fill="#62ffd4" stroke="none"><circle cx="26" cy="24" r="5"/><circle cx="26" cy="51" r="5"/><circle cx="26" cy="78" r="5"/></g>',
    cross:
      '<circle cx="50" cy="50" r="37" fill="#ff617e"/><path d="m35 35 30 30m0-30L35 65" stroke="#fff7cc" stroke-width="11"/>',
  };
  const svg = (content) =>
    `<svg aria-hidden="true" viewBox="0 0 100 100" stroke="#150f32" stroke-linecap="round" stroke-linejoin="round" stroke-width="5">${content}</svg>`;
  const photo = (name) => `<img alt="" src="/landing/${name}" loading="lazy" />`;
  function art(key) {
    if (drawings[key]) return svg(drawings[key]);
    if (key === 'tails')
      return svg(
        '<circle cx="50" cy="50" r="42" fill="#a69beb"/><circle cx="50" cy="50" r="32" fill="#6453b1" stroke="#8179d2"/><path d="M35 50h30" stroke="#e3defb" stroke-width="10"/>',
      );
    if (key === 'cards') return `<span class="fheFan">${photo('back.png').repeat(3)}</span>`;
    if (key === 'duel') return photo('duel.svg');
    if (key === 'fighter') return photo('studio/blue.webp');
    if (key === 'jackpot') return photo('chest38.png');
    if (key === 'aurora' || key === 'solstice') return `<span class="fheSkin ${key}"></span>`;
    return `<span class="fheNumber">${key}</span>`;
  }
  const arrow = '<span class="fheTrail" aria-hidden="true"><i></i></span>';
  const step = (item, i, interactive) => {
    const [image, label, meta] = item;
    const body = `<span class="fheArt" aria-hidden="true">${art(image)}</span><strong>${label}</strong><small>${meta}</small>`;
    return interactive
      ? `<button type="button" data-stage="${i}" aria-pressed="${!i}">${body}</button>`
      : `<div>${body}</div>`;
  };
  const track = (nodes, interactive = false) =>
    `<div class="fheTrack">${nodes.map((node, i) => step(node, i, interactive)).join(arrow)}</div>`;
  const link = (page = 'contracts', label = 'Zama & contracts') =>
    `<a class="fheLink" href="/docs/${page}">${label} →</a>`;
  const scene = (tag, nodes, caption, dest, cta) =>
    `<figure class="fheScene" aria-label="${tag}"><div class="fheBand">${tag}</div>${track(nodes)}<figcaption>${caption} ${link(dest, cta)}</figcaption></figure>`;
  const local = () =>
    `<div class="fheNote">${svg(drawings.local)}<span><b>Practice runs in your browser.</b> Picks and points stay on this device. Switch to Standard to see how Zama handles Sepolia matches.</span></div>`;
  const steps = [
    [
      'cards',
      'Your browser',
      'Secret pick',
      'Your browser encrypts five random masks with Zama. Each secret pick uses a fresh mask, so the public transaction carries a masked number instead of your card.',
    ],
    [
      'chip',
      'BlindFightV6',
      'FHE scoring',
      'The match contract compares public knockout facts with encrypted card conditions. Zama coprocessors compute the matches and add points while the cards stay encrypted.',
    ],
    [
      'receipt',
      'Verdict',
      'Public result',
      'After six reports, the contract compares encrypted totals. Zama’s key management service signs the public outcome. The contract verifies the proof and records the verdict.',
    ],
    [
      'league',
      'SecretLeague',
      'Rated bot fight',
      'For a rated bot fight, the league can use your encrypted total in the settlement transaction. It adds the points to your hidden faction, even if you lost.',
    ],
  ];
  const links = [
    ['BlindFightV6', '0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416', 'Current match contract'],
    ['SecretLeague', '0xD2cFBFE24eE441175DC212c0325e77B250C231C9', 'Season 1 contract'],
    ['BlindFight · D5', '0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B', 'Earlier matches in Scanner'],
  ];
  const learn = `<div class="links">${external('https://docs.zama.org/protocol/protocol/overview', 'Zama protocol')}${external('https://docs.zama.org/protocol/solidity-guides/smart-contract/acl', 'Access permissions')}</div>`;
  function network() {
    const layer = (icon, name, action) =>
      `<div>${svg(drawings[icon])}<span><b>${name}</b>${action}</span></div>`;
    return `<figure class="fheNet" aria-label="From an encrypted calculation to two different access rules">
      <div class="fheStack">
        ${layer('receipt', 'Sepolia · BlindFightV6', 'Defines the calculation and permissions.')}
        ${layer('chip', 'Zama coprocessors', 'Compute on encrypted cards and scores.')}
        ${layer('seal', 'Gateway + KMS', 'Coordinate authorized decryption.')}
      </div>
      <div class="fheFork">
        ${layer('eye', 'Player only', 'A private hit clue')}
        ${layer('receipt', 'Public', 'A signed verdict')}
      </div>
    </figure>`;
  }
  function contracts() {
    return `<div class="eyebrow">Ethereum Sepolia · Chain 11155111</div><h1>Zama &amp; contracts</h1>
 <p class="intro">How can a card score points without giving away your plan? Fully homomorphic encryption (FHE) lets the game check a condition and add points while the card stays encrypted.</p>
 <figure class="fheScene fheRoad" aria-label="How a ranked bot match works">
  <div class="fheTop"><span class="fheBand">Inside a ranked fight</span><button type="button" class="fheRun" aria-label="Play diagram">▶ Play</button></div>
  ${track(steps, true)}
  <figcaption><b class="fheCount">1 / 4</b><span>${steps[0][3]}</span></figcaption>
 </figure>
 <div class="links">${link('receipts', 'Trace match #7')}${link('privacy', 'Who can see what?')}</div>
 <h2>One KO, three views</h2>
 <p>It’s round two of an FHE Duel. You picked Skeet. Your rival secretly picked Clipped Wings. You catch them in midair. Switch views to see how much of that play each side can read.</p>
 ${lab('views', 'Midair KO', ['You', 'Rival', 'Public'])}
 <p>Both cards match the same KO. With room under the mission cap and before twists, you earn <strong>2 points for Skeet</strong> and <strong>2 for hitting the weakness</strong>. The clue only answers the weakness question. It doesn’t tell you the final score.</p>
 <h2>Two contracts, one fight</h2>
 <p><b>BlindFightV6</b> answers “Who won?” It checks the facts in six round reports against secret cards, applies the twists and compares the totals. The public result identifies the winner without listing both scores.</p>
 <p><b>SecretLeague</b> answers “Where do the points go?” In a registered ranked bot match, it can add your encrypted score to the faction you chose that day. The duel above gets a verdict but earns no league points.</p>
 <h3>Follow the contract calls</h3>
 ${glossary('1 · How a secret pick reaches BlindFightV6', `<p>In a bot match, <code>createBotMatch</code> imports five encrypted bytes and an input proof. In a duel, both players supply their own bytes through <code>createPvP</code> and <code>joinPvP</code>. <code>FHE.fromExternal</code> checks the encrypted inputs.</p><p>Each byte is a one-use mask. The browser sends the chosen slot minus that mask, wrapping around at 256. Inside <code>draft</code> or <code>lockPick</code>, FHE adds the encrypted mask back and recovers an encrypted slot. For example, slot 2 with mask 173 gives <code>(2 − 173) mod 256 = 85</code>. The transaction shows 85. Adding the encrypted mask gives an encrypted 2.</p>${link('cards', 'Explore the deal')}`)}
 ${glossary('2 · Who can read the deal?', `<p><code>FHE.randEuint32</code> draws three values. The public seed sets the Power and Curse offers. The secret seed lets the human seats see the private offers. A third draw stays with the contract for bot choices and the Jackpot twist.</p><p>Seeing the same offers in a duel doesn’t reveal the other player’s pick. Each player gets permission to decrypt their own chosen cards. Public handles identify encrypted values, but reading a handle gives no decryption permission.</p>${link('cards/jackpot', 'Try the Jackpot twist')}`)}
 ${glossary('3 · From the arena to a verified outcome', `<p>The arena runs in the browser. A bot match accepts reports from the human seat. An FHE Duel requires both players’ EIP-712 signatures on each round report. The report includes the winner and knockout facts.</p><p><code>report</code> updates encrypted counters. <code>prepareScore</code> loads twist rules. After six reports, <code>finalize</code> computes both totals and flags the outcome for public decryption. <code>settle</code> checks the signed result against the stored handle with <code>FHE.checkSignatures</code>.</p>${link('scoring', 'See a score example')}`)}
 ${glossary('4 · How points enter SecretLeague', `<p><code>pickFaction</code> imports an encrypted daily choice. Before the first report, <code>startRated</code> registers a fresh bot match and spends one of ten starts. The player, day and match ID are public.</p><p>During settlement, <code>FHE.allowTransient</code> grants the league use of the encrypted total for that transaction. <code>credit</code> checks the player, deadline and registration. For each faction, <code>FHE.select</code> adds either the points or encrypted zero. The event leaves out the chosen faction and score.</p>${link('league', 'See the jackpot')}`)}
 <h2>What Zama runs</h2>
 <p>The same fight produces different results for different audiences. The contract sets a separate access rule for each output. The key management service (KMS) handles decryption.</p>
 ${network()}
 <h3>Why the verdict can arrive later</h3>
 <p>The last KO ends the action in your browser. The contract still needs all six reports to calculate the result. Zama’s coprocessors perform the encrypted arithmetic. The contract then marks the outcome for public decryption.</p>
 <p>Look for <code>MatchFinalized</code> when the encrypted outcome is ready. Once the contract verifies the decryption proof, <code>MatchSettled</code> records the verdict. The proof covers the calculation from the submitted facts. It can’t replay the fight or check a collision.</p>
 ${glossary('Permission to compute and permission to read', `<p>The access control list (ACL) records which addresses can use each encrypted value. <code>FHE.allowThis</code> keeps the contract’s access. <code>FHE.allow</code> gives a specific player access, for example to a private hit clue.</p><p>The browser uses the relayer to request decryption. Authorized players can read private results. A separate public decryption path returns clear values and a proof for outputs the contract has marked public.</p>`)}
 ${learn}
 <h2>Deployed contracts</h2><p>Open a public address on Sepolia to inspect its transactions. The D5 archive has its own match numbers.</p>
 <div class="fheAddresses">${links.map(([name, address, role]) => `<div><b>${name}</b> <span>${role}</span>${external(explorer + 'address/' + address, address)}</div>`).join('')}</div>
 <div class="links">${link('receipts', 'Read a receipt')}${link('chests', 'Follow a chest drop')}</div>`;
  }

  const examples = {
    7: [
      '0xe535094160cc138c259a7623f3803bed3d95bf6120744cb1206989790d0d6739',
      'Credited',
      'Day 1',
      'The bot won all six rounds. SecretLeague still credited the player’s encrypted total to day 1. The event confirms credit without revealing the number of points or the faction.',
    ],
    5: [
      '0xcb2f9d78163b1300191bfee42fa5886d85ae8e80bcfd7d4b3f4cd056ebdbcadd',
      'Credit<wbr>Skipped',
      'Unrated',
      'The game recorded a verdict. The league returned reason 1, meaning the match had no rated registration. It stays in All fights and adds no league points.',
    ],
  };
  function trace(id) {
    const [hash, event, meta, note] = examples[id];
    return `${track([
      ['duel', 'Match #' + id, 'BlindFightV6'],
      ['receipt', 'Match<wbr>Settled', 'Verdict'],
      [id === 7 ? 'league' : 'cross', event, meta],
    ])}
   <figcaption>${note} ${external(explorer + 'tx/' + hash + '#eventlog', 'View #' + id + ' logs')}</figcaption>`;
  }
  function receipts() {
    return `<div class="eyebrow">Sepolia · Real match receipts</div><h1>Match receipts</h1>
   <p class="intro">Did a match count toward the jackpot? Compare two Season 1 transactions. Both fights ended, but only one earned league credit.</p>
   <figure class="fheScene" aria-label="Compare two Sepolia receipts">
    <div class="fheTop"><span class="fheBand">BlindFightV6</span>${switches('receipt', ['Match #7', 'Match #5'])}</div>
    <div data-output="receipt" aria-live="polite">${trace(7)}</div>
   </figure>
   <h2>Read the logs yourself</h2>
   <p>Choose match #7 and open its logs. Find <code>MatchSettled</code> under BlindFightV6, then look for <code>Credited</code> under SecretLeague in the same transaction. Compare #5. Its transaction also succeeded, but <code>CreditSkipped</code> explains why it added no points.</p>
   <h2>Follow the events</h2>
   <div class="lesson"><b>1</b><div><h3>Read the round reports</h3><p>Look for six <code>ReportAccepted</code> events across the match. Each records the round, its winner and a hash of the knockout data. The report transaction contains the facts used for scoring.</p></div></div>
   <div class="lesson"><b>2</b><div><h3>Check the verdict</h3><p><code>MatchFinalized</code> identifies the encrypted result. Once Zama’s decryption proof passes, <code>MatchSettled</code> records a draw (0), a win for seat A (1) or a win for seat B (2). The bot is seat B.</p></div></div>
   <div class="lesson"><b>3</b><div><h3>Look for league credit</h3><p>In the settlement transaction, check for <code>Credited</code> from SecretLeague with the same match ID. Day 0 in the contract is Day 1 in the game. The ranked filter checks the player as well.</p></div></div>
   ${glossary('Why can a settled fight miss the league?', `<p><code>CreditSkipped</code> distinguishes an unrated match, duplicate credit, a player mismatch, a late result or missing permission to use the points. If the callback reverts, the game can emit <code>LeagueCreditFailed</code> and keep the verdict.</p>`)}
   ${glossary('What does the proof cover?', `<p>The settlement checks the decrypted outcome of scoring against the submitted reports. Movement and collisions happen in the game client. A receipt cannot replay the physics or establish that every reported move happened.</p>`)}
   <h2>Open the history</h2><p>Open Recent fights to see V6 results on Sepolia. The full Scanner shows earlier D5 receipts. Match IDs belong to one contract, so check the version before comparing results.</p>
   <div class="links"><a href="/history">Recent fights →</a>${external('/play/?scanner=10', 'D5 match #10')}${link()}</div>`;
  }
  function switches(id, labels) {
    return `<div class="fheChoose" role="group" aria-label="Choose example">${labels.map((text, i) => `<button type="button" data-example="${id}" aria-pressed="${!i}">${text}</button>`).join('')}</div>`;
  }
  function lab(id, tag, labels) {
    return `<figure class="fheScene" aria-label="${tag}"><div class="fheTop"><span class="fheBand">${tag}</span>${switches(id, labels)}</div><div data-output="${id}" aria-live="polite">${example(id, 0)}</div></figure>`;
  }
  function example(id, i) {
    if (id === 'receipt') return trace(i ? 5 : 7);
    let nodes, caption;
    if (id === 'views') {
      const views = [
        ['cards', 'Skeet', 'Your mission', 'eye', 'Hit', 'Private clue',
          'You know your mission and learn that the KO matched a weakness. Both Clipped Wings and Vertigo fit, so the clue alone can’t identify the card.'],
        ['cards', 'Clipped Wings', 'Their weakness', 'seal', 'Hidden', 'Your mission',
          'Your rival knows which weakness they chose. They saw the same KO and can guess your plan, but they can’t read your mission from the report.'],
        ['receipt', 'Round report', 'Public facts', 'chip', 'Encrypted', 'Card checks',
          'A spectator can read the reported KO facts. The private clue and both card names stay hidden during play. Settlement publishes the verdict.'],
      ];
      const view = views[i];
      nodes = [['duel', 'Midair KO', 'Both players'], view.slice(0, 3), view.slice(3, 6)];
      caption = view[6];
    } else if (id === 'coin') {
      nodes = [
        ['cards', 'Jackpot', 'Hidden twist'],
        [i ? 'tails' : 'coin', 'Private flip', 'Zama FHE'],
        [i ? '0' : '+4', 'Bonus', 'Match points'],
      ];
      caption =
        'Each player gets a separate encrypted coin flip. With Jackpot active, BlindFightV6 adds four points on heads and zero on tails. The season Gem pool is separate.';
    } else if (id === 'hit') {
      nodes = [
        ['duel', i ? 'Grounded' : 'In midair', 'Reported KO'],
        ['chip', 'Skeet', 'FHE check'],
        [i ? '0' : '+2', i ? 'No match' : 'Mission hit', 'Base points'],
      ];
      caption =
        (i
          ? 'A grounded rival doesn’t trigger Skeet.'
          : 'An airborne KO triggers Skeet when the mission is active.') +
        ' BlindFightV6 checks the public fact against the encrypted card. This example assumes room under the mission cap and no twist.';
    } else if (id === 'skin') {
      nodes = [
        ['cards', 'Secret deal', 'Bot match'],
        [String(i), 'Bit 28', 'Private draw'],
        [i ? 'aurora' : 'solstice', i ? 'Aurora' : 'Solstice', 'First chest'],
      ];
      caption =
        'With permission from BlindFightV6, your browser decrypts the deal through Zama. Bit 28 selects one of two legendary finishes. This example changes the illustration only.';
    } else if (id === 'chest') {
      nodes = i
        ? [
            ['duel', 'Your KO', 'Round report'],
            ['chip', 'Private hit', 'Zama FHE'],
            ['aurora', 'Bonus skin', 'One of eight'],
          ]
        : [
            ['seal', 'Private deal', 'BlindFightV6'],
            ['local', 'Your browser', 'Authorized read'],
            ['solstice', 'First chest', 'Legendary skin'],
          ];
      caption = i
        ? 'Once per match, a positive decrypted weakness clue unlocks a bonus chest. Three separate bits of the deal select its finish. A missing clue cannot unlock it.'
        : 'In a Sepolia bot match, the browser reads the private deal and selects Aurora or Solstice for the first chest. Clothing rolls locally.';
    } else {
      nodes = [
        ['cards', 'Your pick', 'Mission'],
        [i ? 'seal' : 'eye', i ? 'Sealed' : 'Visible', i ? 'Other players' : 'Your screen'],
        ['receipt', 'Verdict', 'Public'],
      ];
      caption = i
        ? 'A spectator can read public reports and the settled winner. Your chosen card and score rows stay encrypted by default.'
        : 'You can decrypt your own pick and hit clues. After settlement, the contract can grant you access to your own score breakdown.';
    }
    return (
      track(nodes) +
      `<figcaption>${caption} ${id === 'chest' ? link('collection', 'Try the skin draw') : link()}</figcaption>`
    );
  }
  const cardLabel = (type, mode) =>
    mode === 'practice' ? 'Local' : ['Power', 'Curse'].includes(type) ? 'Public' : 'Encrypted';
  function cards(mode, kind) {
    if (mode === 'practice') return local();
    if (kind === 'Twist')
      return (
        lab('coin', 'Jackpot · Example flip', ['Heads', 'Tails']) +
        glossary(
          'Where does the coin flip come from?',
          `<p>BlindFightV6 keeps a third random draw private. In <code>prepareScore</code>, bit 30 is the coin for seat A and bit 31 is the coin for seat B. These are separate from the deal used for chest drops.</p><p><code>FHE.select</code> picks four or zero based on the encrypted twist and coin. <code>finalize</code> adds the bonus to the encrypted total. The public verdict leaves the coin hidden.</p>${link('league', 'Explore the season jackpot')}`,
        )
      );
    if (cardLabel(kind, mode) === 'Public')
      return scene(
        'Public effects · Sepolia',
        [
          ['chip', 'Zama draw', 'Public seed'],
          ['receipt', 'Proof checked', 'BlindFightV6'],
          ['eye', 'Visible effect', 'Both players'],
        ],
        'The contract verifies the public seed. Both players can reconstruct the Power and Curse offers. Their effects are visible in the arena.',
      );
    return scene(
      'Secret picks · Sepolia',
      [
        ['cards', 'Pick a card', 'Your browser'],
        ['seal', 'Masked slot', 'Transaction'],
        ['chip', 'Secret rule', 'Zama FHE'],
      ],
      'Missions, weaknesses and twists stay encrypted in a Sepolia match. Both players can see the offers in an FHE Duel. Each can decrypt only their own picks. Powers and curses are public.',
    );
  }
  const heading = {
    start: () =>
      scene(
        'A Sepolia match',
        [
          ['cards', 'Secret pick', 'Your browser'],
          ['chip', 'Hidden score', 'Zama FHE'],
          ['receipt', 'Public verdict', 'Sepolia'],
        ],
        'The game reports what happened. BlindFightV6 uses encrypted cards to score it. Practice runs locally.',
      ),
    clues: () =>
      scene(
        'A clue only you can read',
        [
          ['duel', 'Midair KO', 'Public fact'],
          ['chip', 'Weakness', 'Encrypted check'],
          ['eye', 'Hit or miss', 'Your clue'],
        ],
        'BlindFightV6 checks the KO against the rival’s weakness. Zama lets the player who scored that KO decrypt a yes or no clue. The rival’s card name stays hidden.',
        'privacy',
        'Compare views',
      ),
    scoring: (mode) =>
      mode === 'practice' ? local() : lab('hit', 'Skeet · Example KO', ['Midair', 'Grounded']),
    chests: () => lab('chest', 'Sepolia bot match', ['First chest', 'Bonus chest']),
    collection: () => lab('skin', 'Zama · Sample draw', ['Solstice', 'Aurora']),
    privacy: () => lab('view', 'FHE Duel', ['Your view', 'Spectator']),
    league: () =>
      scene(
        'SecretLeague · Day 1 example',
        [
          ['league', 'Daily pick', 'Encrypted'],
          ['chip', 'Match points', 'Private credit'],
          ['receipt', 'Team totals', 'After closing'],
        ],
        'Zama adds the points to one hidden faction. After the day ends and a 30-minute grace period passes, a proof can publish the three point totals and pick counts.',
        'receipts',
        'Trace a ranked fight',
      ),
    jackpot: () =>
      scene(
        'Season 1 · Gem rewards',
        [
          ['receipt', '7 days', 'Public totals'],
          ['server', 'Game server', 'Ranks players'],
          ['gem', '1,250 Gems', 'In-game ledger'],
        ],
        'After the season, SecretLeague publishes player totals by faction with a Zama proof. The game server ranks positive faction totals from lowest to highest. It awards 600, 300 and 100 Gems to their top eligible players and 250 to the overall leader.',
        'contracts',
        'See the contracts',
      ),
  };
  const compact = (page) =>
    `<div class="fheNote">${svg(page === 'controls' ? drawings.local : drawings.chip)}<span>${page === 'controls' ? 'Movement and taps stay in the game. In a Sepolia match, locking a secret card sends a masked choice to BlindFightV6.' : 'The game simulates the arena. On Sepolia, it reports KO facts such as a midair hit. Zama checks them against encrypted cards.'} ${link(page === 'controls' ? 'cards' : 'scoring', page === 'controls' ? 'How picks work' : 'See the scoring')}</span></div>`;

  function bind(root) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const road = root.querySelector('.fheRoad');
    const run = road?.querySelector('.fheRun');
    let current = 0,
      playing = !reduce.matches,
      visible = false,
      timer;
    function schedule() {
      clearTimeout(timer);
      if (!road) return;
      const text = playing ? 'Pause' : current === steps.length - 1 ? 'Replay' : 'Play';
      run.textContent = (playing ? 'Ⅱ ' : text === 'Replay' ? '↻ ' : '▶ ') + text;
      run.setAttribute('aria-label', text + ' diagram');
      if (playing && visible && !document.hidden) timer = setTimeout(() => setStep(current + 1), 5200);
    }
    function setStep(index, keyboard = false) {
      current = index;
      if (index === steps.length - 1) playing = false;
      road.classList.toggle('fheInstant', keyboard);
      road
        .querySelectorAll('[data-stage]')
        .forEach((b, j) => b.setAttribute('aria-pressed', String(index === j)));
      road.querySelector('.fheCount').textContent = `${current + 1} / ${steps.length}`;
      road.querySelector('figcaption span').textContent = steps[index][3];
      schedule();
    }
    function click(e) {
      const b = e.target.closest('button');
      if (!b) return;
      if (b === run) {
        playing = !playing;
        if (playing && current === steps.length - 1) setStep(0, !e.detail);
        else schedule();
      } else if (b.hasAttribute('data-stage')) {
        playing = false;
        setStep(Number(b.dataset.stage), !e.detail);
      } else if (b.dataset.example && b.getAttribute('aria-pressed') !== 'true') {
        const figure = b.closest('figure');
        figure.classList.toggle('fheInstant', !e.detail);
        const siblings = [...b.parentElement.children];
        siblings.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        figure.querySelector('[data-output]').innerHTML = example(b.dataset.example, siblings.indexOf(b));
      }
    }
    function motionChanged() {
      if (reduce.matches) {
        playing = false;
        schedule();
      }
    }
    root.addEventListener('click', click);
    if (!window.IntersectionObserver) {
      visible = true;
      playing = false;
      schedule();
      return () => {
        clearTimeout(timer);
        root.removeEventListener('click', click);
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const node = entry.target;
          if (entry.isIntersecting) node.classList.add('fheSeen');
          if (node === road) {
            visible = entry.isIntersecting;
            schedule();
          } else if (entry.isIntersecting) observer.unobserve(node);
        }
      },
      { threshold: 0.25 },
    );
    root.querySelectorAll('.fheScene, .fheNet').forEach((node) => observer.observe(node));
    if (road) {
      schedule();
      document.addEventListener('visibilitychange', schedule);
      reduce.addEventListener('change', motionChanged);
    }
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      reduce.removeEventListener('change', motionChanged);
      root.removeEventListener('click', click);
    };
  }
  return { art, contracts, receipts, heading, cards, cardLabel, compact, bind, link, glossary };
})();
