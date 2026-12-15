(() => {
  const trigger = document.querySelector('.deckTrigger');
  const viewer = document.getElementById('deckViewer');
  if (typeof guideData === 'undefined' || !viewer.showModal) return;

  const filters = viewer.querySelector('.deckTypes');
  const fan = viewer.querySelector('.deckFan');
  const counter = viewer.querySelector('output');
  const cards = guideData.standard.cards;
  // Start with one new example per type, then keep the library's order.
  const featured = ['mis_dive_bomb', 'vul_glass_jaw', 'int_jackpot', 'upg_double_jump', 'cur_glass_bones'];
  const all = [
    ...featured.map((id) => cards.find((c) => c.id === id)).filter(Boolean),
    ...cards.filter((c) => !featured.includes(c.id)),
  ];
  let selection = all;
  let index = 0;

  function cardAt(offset) {
    const card = selection[(index + offset + selection.length) % selection.length];
    const face = document.createElement('div');
    face.className = 'deckCard';
    face.dataset.kind = card.type;
    const score = card.rule.match(/^([+−]\d+ pts) · /);
    face.innerHTML = `<div class="deckKind">${card.type}</div>
      <div class="deckArt">${card.art}</div>
      <h3>${card.name}</h3>
      <p>${card.rule.slice(score ? score[0].length : 0)}</p>
      <div class="deckScore">${score ? score[1] : '◆'}</div>`;
    return face;
  }

  function update() {
    const card = selection[index];
    [...fan.children].forEach((face, i) => face.setAttribute('aria-hidden', i !== 1));
    counter.textContent = `${index + 1} / ${selection.length}`;
    counter.setAttribute('aria-label', `${counter.textContent}. ${card.type}. ${card.name}. ${card.rule}`);
  }

  function select(button) {
    for (const other of filters.children) other.setAttribute('aria-pressed', other === button);
    const type = button.dataset.kind;
    selection = type === 'All' ? all : cards.filter((c) => c.type === type);
    index = 0;
    fan.replaceChildren(cardAt(-1), cardAt(0), cardAt(1));
    update();
  }

  function move(step) {
    index = (index + step + selection.length) % selection.length;
    if (step > 0) {
      fan.firstElementChild.remove();
      fan.append(cardAt(1));
    } else {
      fan.lastElementChild.remove();
      fan.prepend(cardAt(-1));
    }
    update();
  }

  for (const type of ['All', ...new Set(cards.map((c) => c.type))]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = type;
    button.dataset.kind = type;
    button.addEventListener('click', () => select(button));
    filters.append(button);
  }
  for (const button of viewer.querySelectorAll('[data-step]')) {
    button.addEventListener('click', () => move(Number(button.dataset.step)));
  }
  viewer.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    move(e.key === 'ArrowRight' ? 1 : -1);
  });

  let start;
  fan.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    fan.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY, face: e.target.closest('.deckCard') };
  });
  fan.addEventListener('pointerup', (e) => {
    if (!start || !fan.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
      move(dx < 0 ? 1 : -1);
    } else if (Math.hypot(dx, dy) < 10) {
      if (start.face === fan.firstElementChild) move(-1);
      if (start.face === fan.lastElementChild) move(1);
    }
    start = null;
  });
  fan.addEventListener('pointercancel', () => {
    start = null;
  });

  trigger.querySelector('span').textContent =
    '+' + (cards.length - document.querySelectorAll('.hands button').length);
  trigger.setAttribute('aria-label', `Browse all ${cards.length} cards`);
  trigger.hidden = false;
  trigger.addEventListener('click', () => {
    if (!fan.childElementCount) select(filters.firstElementChild);
    viewer.showModal();
  });
  viewer.querySelector('.close').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', (e) => {
    if (e.target === viewer) viewer.close();
  });
  viewer.addEventListener('close', () => trigger.focus({ preventScroll: true }));
})();
