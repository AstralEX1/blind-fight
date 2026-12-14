// The illustration follows the trailer's sample week. The figures illustrate
// switches, not public player identities or a live leaderboard.
const stages = [
  {
    name: 'Day 1',
    short: 'Secret pick',
    color: '#ff6c83',
    note: 'You pick Red in secret. Yellow has the fewest points so far.',
  },
  {
    name: 'Day 2',
    short: 'Switch sides',
    color: '#ffdb48',
    note: 'You switch to Yellow. Yesterday’s points stay with Red.',
  },
  {
    name: 'Final',
    short: 'Day 7',
    color: '#ffdc51',
    note: 'Red finishes lowest at 770 points. Its top player wins 600 Gems.',
  },
];
const iconPaths = {
  play: '<path fill="currentColor" d="M6 3 21 12 6 21Z"/>',
  pause: '<path stroke="currentColor" stroke-width="5" d="M8 4v16m8-16v16"/>',
  replay:
    '<path fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round" d="M4 9V3m0 6h6m-5-1a8 8 0 1 1 0 9"/>',
  info: '<circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="7.8" r="1.35" fill="currentColor"/><path stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M12 11.7v5"/>',
  lock: '<rect x="4" y="11" width="16" height="11" rx="3" fill="currentColor"/><path d="M7 11V8a5 5 0 1 1 10 0v3" stroke="currentColor" stroke-width="3" fill="none"/>',
  switch:
    '<path d="M3 7h17l-4-4M21 17H4l4 4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  crown: '<path fill="currentColor" d="M1 5l6 5 5-8 5 8 6-5-3 13H4zm3 15h16v2H4z"/>',
};
function glyph(name) {
  return `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${iconPaths[name]}</svg>`;
}
const tooltip = document.createElement('div');
tooltip.id = 'detail-tip';
tooltip.role = 'tooltip';
tooltip.hidden = true;
document.body.append(tooltip);
let anchor,
  sticky = false,
  delayedClose,
  hoverTimer;
function positionTip() {
  if (!anchor) return;
  let a = anchor.getBoundingClientRect();
  const w = tooltip.offsetWidth,
    h = tooltip.offsetHeight;
  const center = a.left + a.width / 2;
  const left = Math.min(innerWidth - w - 12, Math.max(12, center - w / 2));
  const scene = anchor.closest('.arenaBlock');
  if (scene && a.top < h + 20 && a.bottom < scene.getBoundingClientRect().bottom) {
    const region = scene.getBoundingClientRect();
    if (region.bottom + h + 10 < innerHeight + 1) a = region;
  }
  const below = anchor.classList.contains('lowRule') && a.bottom + h + 20 < innerHeight;
  const top =
    !below && a.top >= h + 20 ? a.top - h - 9 : Math.max(8, Math.min(innerHeight - h - 12, a.bottom + 9));
  tooltip.style.left = left + 'px';
  tooltip.style.top = top + 'px';
  tooltip.style.setProperty('--pointer', Math.min(w - 18, Math.max(18, center - left)) + 'px');
  tooltip.dataset.side = top < a.top ? 'above' : 'below';
}
function hideTip() {
  clearTimeout(delayedClose);
  clearTimeout(hoverTimer);
  if (!anchor) return;
  anchor.removeAttribute('aria-describedby');
  anchor.setAttribute('aria-expanded', 'false');
  tooltip.hidden = true;
  anchor = null;
  sticky = false;
}
function showTip(target, pin = false) {
  clearTimeout(delayedClose);
  if (anchor === target) {
    sticky = sticky || pin;
    return;
  }
  hideTip();
  anchor = target;
  sticky = pin;
  tooltip.textContent = target.dataset.tip;
  tooltip.hidden = false;
  anchor.setAttribute('aria-expanded', 'true');
  anchor.setAttribute('aria-describedby', tooltip.id);
  positionTip();
}
const fine = matchMedia('(hover:hover) and (pointer:fine)');
const hoverLeave = () => {
  if (!sticky) {
    clearTimeout(delayedClose);
    delayedClose = setTimeout(hideTip, 145);
  }
};
tooltip.addEventListener('pointerenter', () => clearTimeout(delayedClose));
tooltip.addEventListener('pointerleave', hoverLeave);
document.addEventListener('pointerover', (e) => {
  const b = e.target.closest('[data-tip]');
  if (b && fine.matches && e.pointerType !== 'touch' && !sticky) {
    if (!b.classList.contains('teamTarget')) showTip(b);
    else {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (!sticky && b.isConnected && b.matches(':hover')) {
          b.dispatchEvent(new Event('inspect-team', { bubbles: true }));
          showTip(b);
        }
      }, 320);
    }
  }
});
document.addEventListener('pointerout', (e) => {
  if (e.target.closest('.teamTarget')) clearTimeout(hoverTimer);
  if (anchor && anchor.contains(e.target) && !anchor.contains(e.relatedTarget) && e.pointerType !== 'touch')
    hoverLeave();
});
document.addEventListener('focusin', (e) => {
  const b = e.target.closest('[data-tip]');
  if (b && b.matches(':focus-visible')) showTip(b);
  else if (anchor && b !== anchor) hideTip();
});
document.addEventListener('focusout', (e) => {
  if (anchor === e.target) hideTip();
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tip]');
  if (b) {
    if (sticky && anchor === b) hideTip();
    else showTip(b, true);
  } else if (!tooltip.contains(e.target)) hideTip();
});
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && anchor) {
      hideTip();
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);
addEventListener('scroll', hideTip, { passive: true });
addEventListener('resize', positionTip);
function hint(label, copy, content = glyph('info'), cls = 'help') {
  return `<button type="button" class="${cls}" aria-label="${label}" aria-expanded="false" data-tip="${copy}">${content}</button>`;
}
function arenaBlock(d = 0, id = 'story') {
  return `<div class="arenaBlock" data-scene="${id}" data-step="${d}">
   <div class="paneHead"><div class="tabs" role="group" aria-label="Example season">${stages.map(({ name }, i) => `<button type="button" aria-pressed="${d === i}" data-day="${i}">${name}</button>`).join('')}</div>
   <div class="sceneTools"><button type="button" class="stepHint" data-tip="" aria-expanded="false"></button><button class="run" type="button" aria-label="Play season"></button></div></div>
   <div class="landscape"><div class="screen">${leagueArt(d, id)}</div><div class="teamInfo"></div></div>
   <span class="visuallyHidden" aria-live="polite"></span></div>`;
}

function mountArena(scene, allowPlayback = false) {
  const stage = scene.querySelector('.screen'),
    run = scene.querySelector('.run'),
    label = scene.querySelector('.stepHint');
  let day = Number(scene.dataset.step),
    playing = false,
    timer = 0,
    onScreen = false,
    fresh = true;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const names = ['Red', 'Blue', 'Yellow'];
  const canRun = () => onScreen && !document.hidden && !document.querySelector('dialog[open]');
  const controls = () => {
    run.setAttribute('aria-label', playing ? 'Pause season' : day === 2 ? 'Replay season' : 'Play season');
    run.innerHTML = glyph(playing ? 'pause' : day === 2 ? 'replay' : 'play');
  };
  function sync() {
    const state = stages[day];
    label.dataset.tip = state.note;
    label.setAttribute('aria-label', state.short + ' · Details');
    label.innerHTML = `<span class="signal" style="color:${state.color}">${glyph(['lock', 'switch', 'crown'][day])}</span><span>${state.short}</span>${glyph('info')}`;
    scene.dataset.step = day;
    scene.querySelectorAll('[data-day]').forEach((el, i) => el.setAttribute('aria-pressed', i === day));
    const row = seasonData[day];
    scene.querySelector('.teamInfo').innerHTML = names
      .map((name, i) => {
        const total = row.points[i].toLocaleString('en-US');
        const prize = row.gems[i];
        const detail =
          day === 2
            ? `${name} ends the week with ${total} points. Its top scorer wins ${prize} Gems.`
            : `${name} has ${total} points. If the season ended here, its leader would earn ${prize} Gems.`;
        return hint(name + ' score and prize', detail, '', 'teamTarget');
      })
      .join('');
    scene.querySelector('[aria-live]').textContent = state.name + '. ' + state.note;
    controls();
  }
  function stop() {
    clearTimeout(timer);
    playing = false;
    controls();
  }
  function go(next, instant = false) {
    if (day === next) return;
    if (anchor && scene.contains(anchor)) hideTip();
    day = next;
    if (instant) stage.innerHTML = leagueArt(day, scene.dataset.scene);
    else changeLeagueArt(stage, day, scene.dataset.scene);
    sync();
  }
  function schedule() {
    clearTimeout(timer);
    if (!playing || !canRun()) return;
    timer = setTimeout(
      () => {
        if (!scene.isConnected || !canRun()) {
          stop();
          return;
        }
        go(day + 1);
        if (day === 2) stop();
        else schedule();
      },
      day === 0 ? 3400 : 4000,
    );
  }
  function start() {
    fresh = false;
    if (day === 2) go(0);
    playing = true;
    controls();
    schedule();
  }
  scene.addEventListener('click', (e) => {
    const step = e.target.closest('[data-day]');
    if (step) {
      fresh = false;
      stop();
      go(+step.dataset.day, e.detail === 0);
    }
    if (e.target.closest('.run')) {
      if (playing) stop();
      else start();
    }
  });
  const pauseOnDetail = (e) => {
    if (!e.target.closest('[data-tip]')) return;
    if (e.type === 'pointerover' && !fine.matches) return;
    fresh = false;
    if (playing) stop();
  };
  scene.addEventListener('inspect-team', pauseOnDetail);
  scene.addEventListener('focusin', pauseOnDetail);
  scene.addEventListener('pointerdown', pauseOnDetail);
  scene.addEventListener('pointerover', (e) => {
    pauseOnDetail(e);
  });
  const tracker = new IntersectionObserver(
    ([entry]) => {
      onScreen = entry.isIntersecting && entry.intersectionRatio > 0.32;
      if (!onScreen) {
        clearTimeout(timer);
        return;
      }
      if (fresh && allowPlayback && !reduced.matches) start();
      else if (playing) schedule();
    },
    { threshold: [0, 0.33, 0.6] },
  );
  const onChange = () => {
    if (reduced.matches) stop();
  };
  document.addEventListener('visibilitychange', schedule);
  reduced.addEventListener('change', onChange);
  tracker.observe(scene);
  sync();
  return () => {
    clearTimeout(timer);
    tracker.disconnect();
    document.removeEventListener('visibilitychange', schedule);
    reduced.removeEventListener('change', onChange);
    hideTip();
  };
}
