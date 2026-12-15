const $ = (s, r = document) => r.querySelector(s),
  $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const cardIcons = [
  '<svg class="cv-art" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M256 16C123.45 16 16 123.45 16 256s107.45 240 240 240 240-107.45 240-240S388.55 16 256 16zm0 60c99.41 0 180 80.59 180 180s-80.59 180-180 180S76 355.41 76 256 156.59 76 256 76zm-15 30a15 15 0 0 0-15 15v30a15 15 0 0 0 15 15h30a15 15 0 0 0 15-15v-30a15 15 0 0 0-15-15h-30zm16.75 90.03A60 60 0 0 0 196 256a60 60 0 0 0 120 0 60 60 0 0 0-58.25-59.97zM121 226a15 15 0 0 0-15 15v30a15 15 0 0 0 15 15h30a15 15 0 0 0 15-15v-30a15 15 0 0 0-15-15h-30zm240 0a15 15 0 0 0-15 15v30a15 15 0 0 0 15 15h30a15 15 0 0 0 15-15v-30a15 15 0 0 0-15-15h-30zM241 346a15 15 0 0 0-15 15v30a15 15 0 0 0 15 15h30a15 15 0 0 0 15-15v-30a15 15 0 0 0-15-15h-30z"></path></svg>',
  '<svg class="cv-art" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M22.472 28.76c107.552 68.108 207.02 121.53 322.01 133.68 40.707 4.3 47.814 34.94 31.675 70.102-26.52 57.774 16.43 143.547 112.342 195.465-5.983 27.987-46.316 51.545-71.16 43.272-20.682-43.168-52.9-88.738-87.806-76.376-71.394 25.286-144.915 30.663-194.836 3.448 66.227-8.987 129.273-26.595 184.8-54.342C219.18 359.013 100.407 359.4 55.4 309.038c91.057 3.638 164.862-5.6 247.26-26.224C192.912 272.707 72.247 252.64 38.277 185.35c80.977 25.247 189.57 34.646 263.032 35.158C186.86 191.675 32.936 112.722 22.47 28.76z"></path></svg>',
  '<svg class="cv-art" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M166.3 71.14l8.1 95.06-14.8 2.6-24.7-91.98 9 94.78-15.7 3-24.9-92.14 9.1 94.94-14.83 2.6L71.8 88.06 83.06 200.9l47.24-8.5L148 290c3.3-1.1 6.8-1.7 10.4-1.7 2.7 0 5.3.3 7.8 1l-18.1-100.1 47.2-8.5zm175.9 5.28c-3.3 29.88-14.3 61.48-27.2 55.48-12.2-5.6-8.9-19.2.4-34.25-15.1 10.75-36.3 17.65-22.4 46.65-14.9-8.5-10.7-25.2-12.9-39.2-21.5 16.1-14.4 43.8-5.7 66.2l11.9 3.5.5-25.2 10.2 18.3c12.2-5.1 12.4-8.5 19.8-15.4-4.7 9.2-7.2 19.2-18 26.5l7.9 2.6c22.9-5.3 57.3-45.6 35.5-105.18zm96.5 39.98c-19.8.2-47.8 21.4-33.6 45.4 13.5-59.9 69.2-13.1 62.9 7.8-8.5 28.2-29 25.9-37.3 40.6l14.4 5c64.9-24.2 43.8-95.6-4.5-98.7-.6 0-1.2-.1-1.9-.1zm-166.8 77.1l-6.5 32 23.1 5.5 12.2-29.6zm153.2 33.8l-20.4 70.2c4.7-2.4 9.9-3.8 15.4-3.8 2.2 0 4.4.2 6.5.6l14.4-61.5zm-156.7 12.2c-11.3 0-20.4 10.3-20.4 23 0 12.3 8.6 22.4 19.5 22.9 2.2 9.5 4.5 19 7.1 28.5 5.6 2.9 10.5 7.2 14.4 12.3 7.1 9.5 11.2 21.9 11.2 35.5 0 6-.8 11.8-2.3 17.3.2.4.4.9.6 1.3l29.5 5.2-7.8 80.6 6.5 27.9h60.6l-9.7-103.7-.6-7.1c9.5-3.3 19.1-6 26.6-8.1l-25.6-5.5c-6.6 6-14.9 9.8-24.1 9.8-12.1 0-22.7-6.6-29.8-16-6.3-8.4-10.2-19.2-11-31-10-20-19.7-40.2-25.4-62.5 4.1-13.9-8.3-30-19.3-30.4zM84.42 249.7c-11.26 0-16.87 5.8-16.86 14.6 0 5-.56 11.1 4.48 14.1-2.53 7.9-5.51 15.5-8.74 23 4.58 1.5 8.79 4 12.5 7.2.14-.2.27-.4.41-.6 4.32-5.7 9.95-10.4 16.4-13.2 1.32-5.4 2.58-10.8 3.77-16.2 5.32-3 8.42-7.8 8.42-12.9 0-8.8-9.12-16-20.38-16zm269.48 44.7c-5.6 0-10.9 2.9-15.4 8.9-4.5 5.9-7.6 14.7-7.6 24.6 0 9.9 3.1 18.7 7.6 24.6 4.5 6 9.8 8.9 15.4 8.9s10.9-2.9 15.4-8.9c4.5-5.9 7.5-14.7 7.5-24.6 0-9.9-3-18.7-7.5-24.6-4.5-6-9.8-8.9-15.4-8.9zm-195.5 11.9c-5.6 0-10.9 2.9-15.4 8.9-4.5 5.9-7.6 14.7-7.6 24.6 0 9.9 3.1 18.7 7.6 24.6 4.5 6 9.8 8.9 15.4 8.9s10.9-2.9 15.4-8.9c4.5-5.9 7.5-14.7 7.5-24.6 0-9.9-3-18.7-7.5-24.6-4.5-6-9.8-8.9-15.4-8.9zM106 310c-5.6 0-10.94 2.9-15.4 8.9-1.13 1.5-2.17 3.2-3.1 5 3.92 8 6.09 17.3 6.09 27.2 0 6.2-.84 12.1-2.42 17.6l15.23 3.3 14.3-3c.8-1 1.7-2.2 2.3-3.2-3.6-7.7-5.6-16.6-5.6-26 0-7.6 1.3-14.8 3.6-21.4-4.4-5.6-9.5-8.4-15-8.4zm314.1 1.7c-5.6 0-10.9 2.9-15.4 8.9-4.5 5.9-7.5 14.7-7.5 24.6 0 3.7.4 7.2 1.2 10.4l17.9 3.9c0-1.3-.1-2.7-.1-4.1 0-13.6 4.1-26 11.2-35.5 1.1-1.4 2.3-2.8 3.5-4.1-3.3-2.8-7-4.1-10.8-4.1zm-367.46 5.9c-5.59 0-10.94 2.9-15.4 8.9-4.46 5.9-7.55 14.7-7.55 24.6 0 9.9 3.09 18.7 7.55 24.6 4.46 6 9.81 8.9 15.4 8.9s10.94-2.9 15.4-8.9c4.46-5.9 7.55-14.7 7.55-24.6 0-9.9-3.09-18.7-7.55-24.6-4.46-6-9.81-8.9-15.4-8.9zm148.96 2.2c-1.7 0-3.5.3-5.1.9 1.8 5.9 2.8 12.4 2.8 19.1 0 10.3-2.3 19.8-6.4 28l26.4 5.8c-.7-3.8-1.1-7.8-1.1-11.9 0-8.1 1.5-15.8 4.1-22.6-1.3-4-3.1-7.6-5.3-10.4-4.5-6-9.8-8.9-15.4-8.9zm255.6 2.1c-5.6 0-10.9 2.9-15.4 8.9-4.5 5.9-7.6 14.7-7.6 24.6.1 9.9 3.1 18.7 7.6 24.6 4.5 6 9.8 8.9 15.4 8.9s10.9-2.9 15.4-8.9c4.5-5.9 7.6-14.7 7.6-24.6 0-9.9-3.1-18.7-7.6-24.6-4.5-6-9.8-8.9-15.4-8.9zm-198 6.3c-5.6 0-10.9 2.9-15.4 8.9-4.5 5.9-7.6 14.7-7.6 24.6 0 9.9 3.1 18.7 7.6 24.6 4.5 6 9.8 8.9 15.4 8.9s10.9-2.9 15.4-8.9c4.5-5.9 7.6-14.7 7.6-24.6 0-9.9-3.1-18.7-7.6-24.6-4.5-6-9.8-8.9-15.4-8.9zm-79 55.2c-6.2 4.9-13.6 7.9-21.8 7.9-7.9 0-15.2-2.8-21.3-7.4l-31.8 6.8L129.4 494h67.7l.4-3.3c-3.6-35.3-7.4-70.6-10.9-105.9zm-97.77 3.2c-7.11 9.4-17.73 16-29.79 16-11.6 0-21.86-6.1-28.94-14.9l-5.7 1.2v66.9l8.15 38.2h70.28l5.27-39.7-15.94-68.4c-1.81-.5-2.37-.6-3.33.7zm343.17 1.7c-10 2.2-19.7 4.7-29.4 7.6l9.2 98.1h84.5l4.1-30.6v-70.9c-2.4-.8-5-1.4-7-1.6-7.1 9.4-17.7 16-29.8 16-14.2-2-24.8-8.4-31.6-18.6zm-197 7.8l-22.4 3.4 9.7 94.5h83.4l9.1-93.7-19.2-3.4c-.1.1-.1.2-.2.3-7.1 9.4-17.7 16-29.8 16-13.2-1.9-24.1-8-30.6-17.1z"></path></svg>',
];
const ko = [
  [
    'Your mission',
    'Skeet',
    '+2',
    'With Skeet active, knocking out an airborne rival earns you two extra points.',
  ],
  [
    'Their weakness',
    'Clipped Wings',
    '−2',
    'If they picked Clipped Wings, the very same KO costs them two points.',
  ],
  [
    'Their twist',
    'Comeback',
    '+4',
    'They can still earn four points at the end if they picked Comeback and won fewer rounds.',
  ],
];
const clip = $('#fight'),
  movie = $('#movie'),
  film = $('video', movie),
  motion = $('#motion');
let paused = reduced.matches,
  visible = true;
function videoPlay() {
  if (paused || !visible || document.hidden || movie.open) {
    clip.pause();
  } else
    clip.play().catch(() => {
      if (visible && !movie.open) {
        paused = true;
        pauseText();
      }
    });
  pauseText();
}
function pauseText() {
  motion.textContent = paused ? '▶' : 'Ⅱ';
  motion.title = paused ? 'Play gameplay' : 'Pause gameplay';
  motion.setAttribute('aria-label', motion.title);
}
motion.onclick = () => {
  paused = !paused;
  videoPlay();
};
reduced.addEventListener('change', () => {
  paused = reduced.matches;
  videoPlay();
});
$('#trailer').onclick = () => {
  movie.showModal();
  clip.pause();
  if (!film.src) film.src = './landing/trailer.mp4';
  film.currentTime = 0;
  film.play().catch(() => {});
};
movie.querySelector('.close').onclick = () => movie.close();
movie.addEventListener('click', (event) => {
  if (event.target === movie) movie.close();
});
movie.onclose = () => {
  film.pause();
  videoPlay();
};
document.addEventListener('visibilitychange', videoPlay);
new IntersectionObserver(([e]) => {
  visible = e.isIntersecting;
  videoPlay();
}).observe($('.hero'));
function cardStep(step) {
  $$('.hands button').forEach((btn, i) => btn.setAttribute('aria-pressed', i == step));
  $('#explain').innerHTML = ko
    .map(
      ([t, n, v, p], i) =>
        `<button data-card="${i}" aria-pressed="${i == step}" class="point r${i}"><span class="mark">${cardIcons[i]}</span><span><small>${t}</small><b>${n} <i>${v}</i></b>${i == step ? `<span class="explanation">${p}</span>` : ''}</span></button>`,
    )
    .join('');
}
cardStep(0);
$('#how').onclick = (e) => {
  let b = e.target.closest('[data-card]');
  if (b) {
    const i = +b.dataset.card;
    cardStep(i);
    if (b.classList.contains('point')) $('.r' + i).focus({ preventScroll: true });
  }
};

const stage = $('#stage');
stage.innerHTML = arenaBlock();
mountArena(stage.firstElementChild, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) motion.click();
});
videoPlay();

// Use shareable paths for landing sections while keeping old bookmarks working.
(() => {
  const routes = new Map([
    ['/', 'top'],
    ['/how-to-play', 'how'],
    ['/mind-games', 'mind'],
    ['/privacy', 'privacy'],
    ['/history', 'history'],
    ['/league', 'league'],
    ['/season-1', 'season-1'],
    ['/season-2', 'season-2'],
    ['/chests', 'chests'],
    ['/collection', 'collection'],
  ]);
  function goToSection(path) {
    const section = document.getElementById(routes.get(path));
    if (!section) return;
    // Avoid the browser restoring a stale pre-load offset after a section jump.
    history.scrollRestoration = path === '/' ? 'auto' : 'manual';
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
  }
  function openBookmark() {
    const hash = location.hash.slice(1);
    const oldLink = hash && [...routes].find(([, id]) => id === hash);
    const path = oldLink ? oldLink[0] : location.pathname;
    if (oldLink) history.replaceState(history.state, '', path + location.search);
    if (oldLink || (path !== '/' && !hash && scrollY === 0)) goToSection(path);
  }
  document.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link = event.target.closest('a[href]');
    if (!link || link.target || link.hasAttribute('download') || link.origin !== location.origin) return;
    if (!routes.has(link.pathname) || link.search || link.hash) return;
    event.preventDefault();
    if (location.pathname !== link.pathname) history.pushState(null, '', link.pathname);
    goToSection(link.pathname);
  });
  window.addEventListener('popstate', () => {
    if (!location.hash && location.pathname !== '/') requestAnimationFrame(() => goToSection(location.pathname));
  });
  window.addEventListener('hashchange', openBookmark);
  document.addEventListener('DOMContentLoaded', openBookmark, { once: true });
})();
