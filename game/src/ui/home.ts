import { cup } from '../league/emblems';
import { chainConfig } from '../chain/config';
import { mountSecretLeague } from '../league/secret-league';
import '../league/secret-league.css';
import { initNickname } from '../league/nickname';
import '../league/nickname.css';

const PLAY_LABEL = 'PLAY';

// Home has three entries (Alex, asks 53-54): PLAY = Secret League vs the Medium bot, PLAY VS FRIENDS = matchmaking,
// PRACTICE = bot with a difficulty choice. Rooms, codes and FHE invites stay reachable through their deep links only.
export function initHome(click: () => void): void {
  const home = document.querySelector<HTMLElement>('#screen-start')!;
  const button = (id: string) => home.querySelector<HTMLButtonElement>('#' + id)!;
  const practice = new URLSearchParams(location.search).has('practice');
  button('choose-mode').hidden = practice;
  home.querySelector<HTMLElement>('#open-practice')!.hidden = practice;
  home.querySelector<HTMLElement>('#bf-mode')!.hidden = practice;
  const jackpot = button('btn-jackpot');
  jackpot.hidden = practice;
  jackpot.insertAdjacentHTML('afterbegin', cup);
  button('btn-board').hidden = practice;
  // Profiles and clans stay in the menu. The room Cups standings are no longer a ranking (Secret League is).
  button('room-league').onclick = () => button('btn-league').click();
  home.querySelector<HTMLElement>('#home-back')!.hidden = !practice;
  home.querySelector<HTMLElement>('#difficulty')!.hidden = !practice;
  const play = button('btn-play');
  play.textContent = PLAY_LABEL;
  const chain = !!chainConfig(location.search);
  const terms = home.querySelector<HTMLElement>('#solo-terms')!;
  terms.hidden = practice;
  if (!practice) {
    terms.textContent = 'Medium bot · Season 1';
    play.setAttribute('aria-describedby', terms.id);
  }
  play.dataset.bfTip = practice ? 'Six rounds against a bot. No transactions.'
    : chain ? 'Secret League match against the Medium bot. Sends Sepolia transactions.' : 'Secret League match against the Medium bot.';
  if (!practice) mountSecretLeague();
  initNickname(click);
  // `?rooms` keeps the old room sheet (matchmaking, create room, code) reachable as a deep link, like ?room= and ?invite=.
  if (new URLSearchParams(location.search).has('rooms')) {
    button('choose-mode').setAttribute('aria-haspopup', 'dialog');
    button('choose-mode').setAttribute('aria-controls', 'home-modes');
  }

  for (const trigger of home.querySelectorAll<HTMLButtonElement>('button[aria-controls^="home-"]')) {
    const dialog = home.querySelector<HTMLDialogElement>('#' + trigger.getAttribute('aria-controls'))!;
    trigger.onclick = e => {
      if (dialog.open) return;
      click();
      dialog.classList.toggle('from-pointer', e.detail !== 0);
      dialog.showModal();
      dialog.scrollTop = 0;
    };
  }
  // Every home sheet closes on its × button, on a click outside it and before a destination opens.
  for (const dialog of home.querySelectorAll<HTMLDialogElement>('dialog.home-sheet')) {
    dialog.addEventListener('click', e => {
      if (!(e.target instanceof Element)) return;
      if (e.target === dialog) {
        const r = dialog.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
      } else if (!e.target.closest('[data-dismiss], #bf-guide, #choose-ranked, #btn-friend, #room-league, .collection-choices button')) return;
      // Close before the destination opens so the browser restores the right focus on Back.
      dialog.close();
      if (e.target === dialog || e.target.closest('[data-dismiss]')) click();
    }, true);
  }
}
