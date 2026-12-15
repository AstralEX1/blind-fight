// Read-only landing feed. The full game scanner indexes D5. Never use a V6 id for a D5 link.
(() => {
  const section = document.getElementById('history');
  const list = section.querySelector('.fightList');
  const detail = section.querySelector('.matchPreview');
  const status = section.querySelector('.feedStatus');
  const refresh = section.querySelector('.refreshFeed');
  const sources = ['https://sepolia.gateway.tenderly.co', 'https://ethereum-sepolia-rpc.publicnode.com'];
  const contracts = {
    '0xad0cc4a0b0ef11cb869f211ac33ea63bec88c58b': 'D5',
    '0x2d76f2535b0c7ff381617ffba8c91f7a2f1ee416': 'V6',
  };
  // Same signatures in BlindFight and BlindFightV6 on Sepolia.
  const created = '0x02a87cf38d576f8d8ce05a2046ed0147ecc74e9ace2d6bee01c62ee8c430d2d0';
  const published = '0xcaace5e3713098b0a39c887df2ab55d65e2d0be5c237122911381b57cece0b65';
  const report = '0x9d779f8a2648c06aeed6bb5411492cf325f136b7efa6506a2f87a24b76cb5050';
  const settled = '0xb18c291a65284e2871a345d02a1a27d77ee4b95ae7bab9288d0eacf2bcd04de0';
  const league = '0xd2cfbfe24ee441175dc212c0325e77b250c231c9';
  const leagueBlock = 12335236;
  // Credited(address indexed player, uint256 indexed matchId, uint8 day)
  const credited = '0x047e0fca85c34e245bafdc72ff80c33f2bc60cf5797cdbf2054dd286b291fe45';
  // Verified example rows from the game scanner. Explicitly labelled until refreshed.
  const archive = [
    {
      version: 'V6',
      id: '2',
      duel: false,
      rounds: [0, 1, 0, 1, 0, 1],
      outcome: 2,
      block: 12335175,
      time: 1797242100,
      hash: '0x8b6d9d1da2db4e608b465857c2d6eade825b1df88eab78459d85ebe585d2a039',
    },
    {
      version: 'D5',
      id: '11',
      duel: false,
      rounds: [1, 0, 1, 0, 0, 1],
      outcome: 2,
      block: 12326353,
      time: 1797130788,
      hash: '0x146dcee2345bc004b3209ef975d0bd139311eb96169a9a36b6fe0f22302a49a6',
    },
    {
      version: 'D5',
      id: '10',
      duel: true,
      rounds: [0, 0, 1, 0, 0, 1],
      outcome: 1,
      block: 12326088,
      time: 1797127356,
      hash: '0x4c956ed6239bd09066d517c2a9905bbf50e44cfcee114bf47923a35e1a3c9e3b',
    },
    {
      version: 'D5',
      id: '8',
      duel: true,
      rounds: [1, 1, 1, 0, 0, 0],
      outcome: 1,
      block: 12326045,
      time: 1797126816,
      hash: '0x9a722e309bd5cdaf99d837937f258e98b1e2d37296e4c535e552daf18e9f6eab',
    },
    {
      version: 'D5',
      id: '7',
      duel: false,
      rounds: [1, 1, 1, 1, 1, 1],
      outcome: 2,
      block: 12326001,
      time: 1797126252,
      hash: '0x8f8e9df037804e7f3ff321e841fbb8467b1cee74de3e74fcd492dd1cf04ad8aa',
    },
  ];
  const word = /^0x[a-f0-9]{64}$/i;
  const zero = '0x' + '0'.repeat(64);
  function decode(logs) {
    const byId = new Map();
    const rows = [];
    logs.sort(
      (a, b) => Number(a.blockNumber) - Number(b.blockNumber) || Number(a.logIndex) - Number(b.logIndex),
    );
    // The hook emits after MatchSettled, in the same transaction. A rated start
    // alone is insufficient. Require the same V6 match and player as the credit.
    const credits = new Map();
    for (const log of logs) {
      if (
        log.address?.toLowerCase() !== league ||
        log.removed ||
        log.topics?.[0] !== credited ||
        log.topics.length !== 3 ||
        !word.test(log.transactionHash) ||
        !word.test(log.topics[1]) ||
        !word.test(log.topics[2]) ||
        !word.test(log.data) ||
        Number(log.data) > 6
      )
        continue;
      const [, player, matchId] = log.topics;
      credits.set([log.transactionHash, matchId, player].join(':').toLowerCase(), Number(log.data) + 1);
    }
    for (const l of logs) {
      const version = contracts[l.address?.toLowerCase()];
      if (
        !version ||
        l.removed ||
        !word.test(l.transactionHash) ||
        !word.test(l.topics?.[1]) ||
        !/^0x(?:[0-9a-f]{64})+$/i.test(l.data)
      )
        continue;
      const [kind, n, a, b] = l.topics;
      const id = BigInt(n).toString();
      const key = version + ':' + id;
      const data = l.data
        .slice(2)
        .match(/.{64}/g)
        .map((w) => '0x' + w.toLowerCase());
      const first = Number(data[0]);
      if (
        kind === created &&
        [1, 2].includes(first) &&
        word.test(a) &&
        word.test(b) &&
        a !== zero &&
        a !== b &&
        (first === 1) === (b === zero)
      ) {
        byId.set(key, {
          id,
          version,
          duel: first === 2,
          seats: [zero, a.toLowerCase(), b.toLowerCase()],
          rounds: [],
        });
      }
      const m = byId.get(key);
      if (!m) continue;
      if (kind === published) m.published = true;
      if (kind === report && data.length === 3 && first === m.rounds.length + 1 && Number(data[1]) <= 2)
        m.rounds.push(Number(data[1]));
      if (
        kind === settled &&
        data.length === 2 &&
        m.published &&
        m.rounds.length === 6 &&
        m.seats[first] === data[1]
      ) {
        rows.push({
          id,
          version,
          duel: m.duel,
          day:
            version === 'V6' && !m.duel
              ? credits.get([l.transactionHash, n, m.seats[1]].join(':').toLowerCase())
              : undefined,
          rounds: m.rounds,
          outcome: first,
          hash: l.transactionHash,
          block: Number(l.blockNumber),
          time: Number(l.blockTimestamp) || 0,
        });
        byId.delete(key);
      }
    }
    return rows.reverse();
  }
  const asHex = (n) => '0x' + n.toString(16);
  async function read(host) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9500);
    async function rpc(method, params = []) {
      const res = await fetch(host, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!res.ok) throw Error('Reader unavailable');
      const body = await res.json();
      if (body.error || body.result == null) throw Error('Missing response');
      return body.result;
    }
    try {
      const [chain, head] = await Promise.all([rpc('eth_chainId'), rpc('eth_blockNumber')]);
      if (Number(chain) !== 11155111 || !Number.isSafeInteger(Number(head))) throw Error('Wrong chain');
      let end = Number(head);
      let logs = [];
      for (let page = 0; page < 2 && end >= 12325698; page++) {
        const start = Math.max(end - 29999, 12325698);
        const entries = await rpc('eth_getLogs', [
          {
            fromBlock: asHex(start),
            toBlock: asHex(end),
            address: [...Object.keys(contracts), league],
            topics: [[created, published, report, settled, credited]],
          },
        ]);
        if (!Array.isArray(entries)) throw Error('Invalid page');
        logs = entries.concat(logs);
        const rows = decode(logs);
        if (
          start === 12325698 ||
          page === 1 ||
          (rows.length >= 5 && (start <= leagueBlock || rows.filter((m) => m.day).length >= 5))
        )
          return rows;
        end = start - 1;
      }
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }
  const score = (m) => [0, 1].map((i) => m.rounds.filter((w) => w === i).length);
  const mode = (m) => (m.duel ? 'FHE Duel' : 'vs Bot');
  const when = (m) =>
    m.time
      ? new Date(m.time * 1000).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        })
      : 'Block ' + m.block;
  let selected;
  function show(m) {
    selected = m.hash;
    for (const button of list.children) button.setAttribute('aria-pressed', button.dataset.key === selected);
    const players = m.duel ? ['Player A', 'Player B'] : ['Player', 'Bot'];
    const result = m.outcome ? players[m.outcome - 1] + ' wins' : 'Draw';
    const [a, b] = score(m);
    detail.href = m.version === 'D5' ? '/play/?scanner=' + m.id : 'https://sepolia.etherscan.io/tx/' + m.hash;
    detail.querySelector('.matchHeader span').textContent =
      mode(m) + ' #' + m.id + ' · ' + (m.day ? 'S1 Day ' + m.day : m.version);
    detail.querySelector('.matchNetwork').lastChild.textContent =
      m.version === 'D5' ? 'Scanner ↗' : 'Sepolia ↗';
    detail.querySelectorAll('.matchPlayer').forEach((el, i) => (el.lastChild.textContent = players[i]));
    detail.querySelector('.matchWin').lastChild.textContent = result;
    detail.querySelector('.matchResult strong').textContent = a + ' – ' + b;
    const labels = m.duel ? ['A', 'B', '–'] : ['P', 'Bot', '–'];
    detail.querySelectorAll('.matchRounds > span').forEach((el, i) => {
      const w = m.rounds[i];
      el.className = ['sideA', 'sideB', ''][w];
      el.querySelector('b').textContent = labels[w];
    });
    detail.setAttribute(
      'aria-label',
      `${m.version} match ${m.id}. ${result}. Rounds won ${a} to ${b}. Round winners ${m.rounds.map((w) => players[w] || 'Tie').join(', ')}. Open ${m.version === 'D5' ? 'Scanner' : 'Sepolia settlement'}`,
    );
    section.querySelector('.fightDate').textContent = m.time
      ? new Date(m.time * 1000).toLocaleString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'UTC',
        }) + ' UTC'
      : 'Sepolia block ' + m.block;
  }
  let interacted = false;
  const options = section.querySelectorAll('[data-feed]');
  const empty = section.querySelector('.fightEmpty');
  const layout = section.querySelector('.proofLayout');
  const jump = document.querySelector('.rankNav a');
  let phase = 'checking';
  let ranked = false;
  let results = archive;
  let updated = false;

  function describeEmpty() {
    const checking = refresh.disabled || phase === 'checking';
    const [title, note] =
      phase === 'pending'
        ? ['No ranked fights yet', 'Season 1 is live on testnet. Credited fights will appear here.']
        : checking
          ? ['Checking Sepolia…', 'Looking for fights credited by the league.']
          : !updated
            ? ['Ranked results unavailable', 'Refresh to try again.']
            : ['No recent ranked fights', 'Only matches credited by the league appear here.'];
    empty.querySelector('strong').textContent = title;
    empty.querySelector('span').textContent = note;
  }

  function render() {
    const rows = (ranked ? results.filter((m) => m.day) : results).slice(0, 5);
    layout.hidden = rows.length === 0;
    empty.hidden = !layout.hidden;
    if (layout.hidden) {
      list.replaceChildren();
      describeEmpty();
      return;
    }
    const focus = document.activeElement?.dataset.key;
    list.replaceChildren(
      ...rows.map((m) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.key = m.hash;
        button.innerHTML = `<span>${mode(m)} <b>#${m.id}</b></span><small>${m.version}</small><strong>${score(m).join(' – ')}</strong><time>${when(m)}</time>`;
        if (m.day) {
          const tag = button.querySelector('small');
          tag.dataset.ranked = '';
          tag.textContent = 'S1';
          tag.title = 'Season 1 · Day ' + m.day;
        }
        button.onclick = () => {
          interacted = true;
          show(m);
          if (
            !matchMedia('(prefers-reduced-motion: reduce)').matches &&
            button.matches(':focus-visible') === false
          )
            detail.querySelector('.matchVersus').animate(
              [
                { opacity: 0.5, transform: 'translateY(7px)' },
                { opacity: 1, transform: 'none' },
              ],
              { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' },
            );
        };
        return button;
      }),
    );
    show((interacted && rows.find((m) => m.hash === selected)) || rows[0]);
    if (focus) [...list.children].find((b) => b.dataset.key === focus)?.focus({ preventScroll: true });
  }
  function chooseFilter(showRanked) {
    if (ranked === showRanked) return;
    ranked = showRanked;
    for (const button of options)
      button.setAttribute('aria-pressed', (button.dataset.feed === 'ranked') === ranked);
    interacted = false;
    render();
  }
  options.forEach((button) => (button.onclick = () => chooseFilter(button.dataset.feed === 'ranked')));
  empty.querySelector('button').onclick = () => {
    chooseFilter(false);
    options[0].focus({ preventScroll: true });
  };
  const rankedLink = () => phase === 'active' || phase === 'ended' || results.some((m) => m.day);
  jump.onclick = () => chooseFilter(rankedLink());
  function updateLink() {
    jump.textContent = rankedLink() ? 'Ranked fights ↑' : 'Recent fights ↑';
  }

  let pending;
  function getRankedStatus() {
    if (pending) return pending;
    pending = readStatus().finally(() => {
      pending = undefined;
    });
    return pending;
  }
  async function readStatus() {
    let message = 'Ranked status unavailable';
    let day = 0;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch('/api/secret-league', {
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!response.ok) throw Error('Status unavailable');
      const { season } = await response.json();
      if (season?.ended === true) {
        phase = 'ended';
        message = 'Ranked play ended';
      } else if (
        season?.active === true &&
        Number.isInteger(season.day) &&
        season.day >= 0 &&
        season.day < 7
      ) {
        phase = 'active';
        day = season.day + 1;
        message = 'Ranked · Day ' + day + ' of 7';
      } else if (season?.started === false) {
        phase = 'pending';
        message = 'Ranked play hasn’t started';
      } else if (season?.started === true && season.active === false) {
        phase = 'scheduled';
        message = 'Ranked play scheduled';
      } else throw Error('Missing season');
    } catch {
      phase = 'unknown';
    } finally {
      clearTimeout(timer);
    }
    for (const el of document.querySelectorAll('.rankState')) {
      el.dataset.state = phase;
      el.style.setProperty('--league-day', day);
      el.textContent = message;
    }
    updateLink();
    if (!empty.hidden) describeEmpty();
  }

  async function update() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    getRankedStatus();
    status.textContent = 'Checking Sepolia…';
    if (!empty.hidden) describeEmpty();
    try {
      for (const source of sources) {
        try {
          const rows = await read(source);
          if (!rows.length) continue;
          results = rows;
          render();
          updateLink();
          status.textContent =
            'Sepolia · Updated ' +
            new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) +
            ' UTC';
          updated = true;
          return;
        } catch {
          /* Try the next reader without merging partial pages. */
        }
      }
      status.textContent = updated
        ? 'Last results · Refresh failed'
        : 'Saved results · Live feed unavailable';
    } finally {
      refresh.disabled = false;
      if (!empty.hidden) describeEmpty();
    }
  }
  render();
  refresh.onclick = update;
  const visible = new Set();
  let poll;
  function watchStatus() {
    clearInterval(poll);
    if (!document.hidden && visible.size) {
      if (visible.has(section) && !updated) update();
      else getRankedStatus();
      poll = setInterval(getRankedStatus, 60000);
    }
  }
  const near = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      watchStatus();
    },
    { rootMargin: '460px' },
  );
  near.observe(section);
  near.observe(document.getElementById('season-1'));
  document.addEventListener('visibilitychange', watchStatus);
})();
