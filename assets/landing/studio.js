(() => {
  const el = (selector) => document.querySelector(selector);
  const items = (selector) => [...document.querySelectorAll(selector)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const easing = getComputedStyle(document.documentElement).getPropertyValue('--ease').trim();
  const active = new WeakMap();
  function effect(node, frames, duration, delay = 0) {
    active.get(node)?.cancel();
    if (reduce.matches) return;
    const anim = node.animate(frames, { duration, delay, easing, fill: 'backwards' });
    active.set(node, anim);
  }
  function choose(buttons, index) {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', i === index));
  }
  const card = (id) => {
    const c = guideData.standard.cards.find((c) => c.id === id);
    const [score, rule] = c.rule.split(' · ');
    return `<span class="factCard ${c.type}"><small>${c.type}</small><span class="factSymbol">${c.art}</span><b>${c.name}</b><span class="factRule">${rule}</span><i>${score.toUpperCase()}</i></span>`;
  };
  const hand = el('.guessHand');
  const answers = [
    'Clipped Wings only fits the midair KO. Try again.',
    'Correct! Vertigo covers both midair and hazard KOs.',
    'Glass Jaw needs a close-range KO. Try again.',
  ];
  hand.innerHTML = ['vul_clipped_wings', 'vul_vertigo', 'vul_glass_jaw']
    .map((id) => `<button type="button" aria-pressed="false">${card(id)}</button>`)
    .join('');
  const guesses = items('.guessHand button');
  guesses.forEach(
    (button, i) =>
      (button.onclick = () => {
        choose(guesses, i);
        const ok = i === 1;
        el('#mind').classList.toggle('solved', ok);
        const reply = el('.guessReply');
        reply.textContent = answers[i];
        effect(
          reply,
          [
            { opacity: 0, transform: 'translateY(6px)' },
            { opacity: 1, transform: 'none' },
          ],
          200,
        );
        if (ok) burst(button, 10);
        else
          effect(
            button.firstElementChild,
            [
              { transform: 'translateX(0)' },
              { transform: 'translateX(-5px)' },
              { transform: 'translateX(4px)' },
              { transform: 'none' },
            ],
            200,
          );
      }),
  );
  el('.duo').innerHTML = ['mis_skeet', 'vul_vertigo']
    .map(
      (id) =>
        `<div class="flip"><div>${card(id)}<img src="./landing/back.png" alt="" loading="lazy" width="775" height="1085"></div></div>`,
    )
    .join('');
  const perspectives = items('.views button');
  const seen = [
    'You see your mission. Their weakness stays sealed.',
    'They see their weakness. Your mission stays sealed.',
    'Blue wins the round. Both picks stay sealed.',
  ];
  function view(i) {
    choose(perspectives, i);
    items('.flip').forEach((c, j) => c.classList.toggle('sealed', i !== j));
    el('.seen').textContent = seen[i];
  }
  view(0);
  perspectives.forEach((b, i) => (b.onclick = () => view(i)));

  function burst(target, count) {
    if (reduce.matches) return;
    target.querySelectorAll('.spark').forEach((s) => s.remove());
    for (let i = 0; i < count; i++) {
      const angle = (i * Math.PI * 2) / count;
      const star = document.createElement('span');
      star.className = 'spark';
      star.setAttribute('aria-hidden', 'true');
      const x = Math.cos(angle) * target.offsetWidth * (0.4 + Math.random() * 0.28);
      const y = Math.sin(angle) * target.offsetHeight * (0.36 + Math.random() * 0.28);
      star.style.color = ['#fff7aa', '#4ff9eb', '#ff94de', '#fff'][i % 4];
      target.append(star);
      const anim = star.animate(
        [
          { opacity: 0, transform: 'scale(.3)' },
          { opacity: 1, offset: 0.2 },
          { opacity: 1, offset: 0.6 },
          { opacity: 0, transform: `translate(${x}px,${y}px) rotate(125deg) scale(1.2)` },
        ],
        {
          duration: 480 + (i % 4) * 65,
          delay: (i % 3) * 27,
          easing: 'cubic-bezier(.18,.7,.31,1)',
          fill: 'both',
        },
      );
      anim.onfinish = () => star.remove();
    }
  }

  // The preview uses the game's rendered outfit and finish sprites. It never touches inventory.
  const base = './landing/studio/';
  const looks = [
    ['blue', 'Crown'],
    ['pink', 'Wizard'],
    ['green', 'Unicorn'],
  ];
  const finishes = [
    ['aurora', 'Aurora', '#5bfbea', '#6437b1'],
    ['solstice', 'Solstice', '#fff4ab', '#fd9828'],
    ['glacier', 'Glacier', '#ecfeff', '#51cfff'],
    ['mango', 'Mango', '#ffd466', '#ff792b'],
    ['mint', 'Mint', '#a2ffcd', '#16b99b'],
    ['punch', 'Fruit Punch', '#ff82a2', '#ea2553'],
    ['taxi', 'Taxi', '#ffdc55', '#1c132b'],
    ['surf', 'High Tide', '#e6f4ff', '#2675de'],
    ['voltage', 'Voltage', '#ecff46', '#6837da'],
    ['sakura', 'Sakura', '#ffe2ed', '#fa357b'],
    ['starlight', 'Starlight', '#ffd178', '#273377'],
    ['prism', 'Prism', '#7e8fff', '#fe70ba'],
  ];
  const order = [16, 11, 21, 12, 14, 17, 13, 15, 18, 19, 20, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
  const position = (n) => `${(n % 6) * 20}% ${(Math.floor(n / 6) * 100) / 3}%`;
  const sprites = (id) => `url("${base}${id}.webp")`;
  const appearance = items('.looks button[aria-pressed]');
  const model = el('.model'),
    weapon = el('.showItem .skinArt');
  let outfit = 0,
    pickup = 0,
    finish = 0;
  const paintButtons = finishes.map(([, name, light, dark], i) => {
    const b = document.createElement('button');
    b.title = name;
    b.setAttribute('aria-label', name);
    b.style.setProperty('--paint', `linear-gradient(135deg,${light} 48%,${dark} 49%)`);
    b.onclick = () => paint(i);
    el('.swatches').append(b);
    return b;
  });
  const gearButtons = order.map((n, i) => {
    const b = document.createElement('button');
    b.setAttribute('aria-label', `Preview arena pickup ${i + 1} of 22`);
    const thumb = document.createElement('span');
    thumb.style.backgroundPosition = position(n);
    b.append(thumb);
    b.onclick = () => equip(i);
    el('.gearChoices').append(b);
    return b;
  });
  function dress(i, animate = true) {
    outfit = i;
    choose(appearance, i);
    model.src = base + looks[i][0] + '.webp';
    model.alt = looks[i][1] + ' outfit';
    if (animate)
      effect(
        model,
        [
          { transform: 'translateY(4%) scale(1.03,.96)' },
          { transform: 'translateY(-6%) rotate(-5deg)', offset: 0.47 },
          { transform: 'none' },
        ],
        420,
      );
  }
  function equip(i, animate = true) {
    pickup = i;
    choose(gearButtons, i);
    weapon.style.backgroundPosition = position(order[i]);
    el('.showItem b').textContent = String(i + 1).padStart(2, '0') + ' / 22';
    if (animate) {
      effect(
        weapon,
        [
          { transform: 'translate(20%,-16%) rotate(18deg) scale(.72)', opacity: 0.3 },
          { transform: 'translate(-2%,3%) rotate(-3deg) scale(1.07)', offset: 0.65 },
          { transform: 'none', opacity: 1 },
        ],
        320,
      );
      effect(el('.showItem'), [{ rotate: '4deg' }, { rotate: '-3deg' }, { rotate: '0deg' }], 300);
    }
  }
  let skinRequest = 0;
  async function paint(i, animate = true) {
    finish = (i + finishes.length) % finishes.length;
    const request = ++skinRequest;
    const [id, name, tone] = finishes[finish];
    const image = new Image();
    image.src = base + id + '.webp';
    try {
      await image.decode();
    } catch {
      if (request === skinRequest) el('.paintBar strong').textContent = 'Try again';
      return;
    }
    if (request !== skinRequest) return;
    choose(paintButtons, finish);
    weapon.style.backgroundImage = sprites(id);
    el('.showItem').style.setProperty('--rim', tone);
    el('.paintBar strong').textContent = name;
    if (animate) {
      effect(
        el('.showItem .shine'),
        [{ transform: 'translateX(-170%) skew(-19deg)' }, { transform: 'translateX(410%) skew(-19deg)' }],
        440,
      );
    }
  }
  appearance.forEach((b, i) => (b.onclick = () => dress(i)));
  items('.paintBar button').forEach((b, i) => (b.onclick = () => paint(finish + (i ? 1 : -1))));
  el('.shuffleKit').onclick = () => {
    const next = (n, count) => (n + 1 + Math.floor(Math.random() * (count - 1))) % count;
    dress(next(outfit, looks.length));
    equip(next(pickup, order.length));
    paint(next(finish, finishes.length));
    burst(el('.tryStage'), 14);
  };
  equip(0, false);
  paint(0, false);
  const loot = el('.lootButton'),
    cta = el('#openLoot'),
    redo = el('.redoLoot');
  const reveal = el('.lootCards');
  let example = -1,
    timer;
  function preview() {
    example = (example + 1) % 6;
    const [, hat] = looks[example % 3],
      [skin, name] = finishes[example % 2];
    const hatImg = reveal.querySelector('img');
    hatImg.src = base + hat.toLowerCase() + '.webp';
    reveal.querySelector('b').textContent = hat;
    reveal.querySelector('.skinArt').style.backgroundImage = sprites(skin);
    reveal.querySelector('.skinArt').style.backgroundPosition = position(order[0]);
    reveal.querySelector('.skinArt + b').textContent = name;
    loot.classList.remove('opened');
    void loot.offsetWidth;
    loot.classList.add('opened');
    clearTimeout(timer);
    timer = setTimeout(() => burst(loot, 20), 230);
    cta.textContent = 'Try it on ↓';
    redo.hidden = false;
    loot.setAttribute('aria-label', 'Preview another sample chest');
    el('.lootNote').textContent = `Preview · ${hat} + ${name} · No items awarded`;
  }
  loot.onclick = redo.onclick = preview;
  cta.onclick = () => {
    if (example < 0) return preview();
    dress(example % 3);
    equip(0);
    paint(example % 2);
    const collection = el('#collection');
    collection.focus({ preventScroll: true });
    collection.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'instant' : 'smooth' });
  };

  const stage = el('.tryStage');
  let start,
    swiped = false;
  stage.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    swiped = false;
  });
  stage.addEventListener('pointerup', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
      swiped = true;
      equip((pickup + (dx < 0 ? 1 : -1) + order.length) % order.length);
    }
    start = null;
  });
  stage.addEventListener('pointercancel', () => {
    start = null;
  });
  el('.styleHero').onclick = (e) => {
    if (!e.detail || !swiped) dress((outfit + 1) % looks.length);
  };
  el('.showItem').onclick = (e) => {
    if (!e.detail || !swiped) equip((pickup + 1) % order.length);
  };
  el('.cardSpread').addEventListener('click', (e) => {
    const selected = e.target.closest('[data-card]');
    if (!selected) return;
    effect(
      selected.firstElementChild,
      [{ transform: 'scale(.96)' }, { transform: 'scale(1.075)', offset: 0.53 }, { transform: 'none' }],
      305,
    );
  });
  el('#deckViewer').addEventListener('close', () =>
    effect(
      el('.deckTrigger'),
      [
        { rotate: '-6deg', scale: 0.9 },
        { rotate: '4deg', scale: 1.04 },
        { rotate: '0deg', scale: 1 },
      ],
      330,
    ),
  );
  el('.deckTrigger').addEventListener('click', () => {
    const faces = items('.deckFan .deckCard');
    faces.forEach((face, i) =>
      effect(
        face,
        [
          { translate: (1 - i) * 56 + '% 9%', opacity: 0.15 },
          { translate: '0 0', opacity: 1 },
        ],
        290,
        i === 1 ? 0 : i === 0 ? 38 : 70,
      ),
    );
  });

  // Enter once, on screen. A user interaction can interrupt the deal.
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const area = entry.target;
        observer.unobserve(area);
        if (area.matches('.cardSpread,.guessHand')) {
          const cards = [...area.querySelectorAll('button')];
          const center = cards[1].getBoundingClientRect();
          cards.forEach((b, i) => {
            const rect = b.getBoundingClientRect();
            const x = (center.x - rect.x) * 0.85,
              y = (center.y - rect.y) * 0.85;
            effect(
              b,
              [
                { translate: `${x}px ${y}px`, rotate: `${(1 - i) * 9}deg`, opacity: 0.4 },
                { translate: '0px 0px', rotate: '0deg', opacity: 1 },
              ],
              [440, 320, 410, 370][i],
              [75, 0, 115, 160][i],
            );
            b.addEventListener('pointerdown', () => active.get(b)?.cancel(), { once: true });
          });
        } else if (area === loot) {
          loot.classList.add('ready');
          effect(
            loot,
            [
              { translate: '0 -12%', opacity: 0.35 },
              { translate: '0 2%', offset: 0.7 },
              { translate: '0 0', opacity: 1 },
            ],
            490,
          );
        } else if (area.matches('.treasure')) {
          area.classList.add('ready');
          effect(
            area,
            [
              { scale: 0.9, rotate: '-5deg' },
              { scale: 1.04, rotate: '2deg', offset: 0.7 },
              { scale: 1, rotate: '0deg' },
            ],
            530,
          );
        } else if (area.matches('.gearChoices')) {
          effect(
            model,
            [
              { translate: '-12% 0', opacity: 0 },
              { translate: '0 0', opacity: 1 },
            ],
            360,
          );
          effect(
            weapon,
            [
              { transform: 'rotate(32deg) scale(.55)', opacity: 0.1 },
              { transform: 'none', opacity: 1 },
            ],
            400,
            105,
          );
        }
      }
    },
    { threshold: 0.25 },
  );
  items('.cardSpread,.guessHand,.lootButton,.treasure,.gearChoices').forEach((node) =>
    observer.observe(node),
  );
})();
