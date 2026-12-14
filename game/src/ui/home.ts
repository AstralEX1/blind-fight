import { cup } from '../league/emblems';
import { chainConfig } from '../chain/config';

const PLAY_LABEL = 'PLAY';

export function initHome(click: () => void): void {
  const home = document.querySelector<HTMLElement>('#screen-start')!;
  const button = (id: string) => home.querySelector<HTMLButtonElement>('#' + id)!;
  const practice = new URLSearchParams(location.search).has('practice');
  button('choose-mode').hidden = practice;
  home.querySelector<HTMLElement>('#bf-mode')!.hidden = practice;
  const jackpot = button('btn-jackpot');
  jackpot.hidden = practice;
  jackpot.insertAdjacentHTML('afterbegin', cup);
  // The monthly PvP Cups board belongs to the menu, not the inactive Jackpot.
  button('room-league').onclick = () => button('btn-league').click();
  home.querySelector<HTMLElement>('#home-back')!.hidden = !practice;
  home.querySelector<HTMLElement>('#difficulty')!.hidden = !practice;
  const play = button('btn-play');
  play.textContent = PLAY_LABEL;
  const chain = !!chainConfig(location.search);
  const terms = home.querySelector<HTMLElement>('#solo-terms')!;
  terms.hidden = practice;
  if (!practice) {
    terms.textContent = 'Easy bot · Unranked' + (chain ? ' · May send Sepolia transactions' : '');
    play.setAttribute('aria-describedby', terms.id);
  }
  play.dataset.bfTip = chain
    ? 'Start a bot match with Sepolia transactions.' : 'Six rounds against a bot. No transactions.';

  for (const trigger of home.querySelectorAll<HTMLButtonElement>('button[aria-controls^="home-"]')) {
    const dialog = home.querySelector<HTMLDialogElement>('#' + trigger.getAttribute('aria-controls'))!;
    trigger.onclick = e => {
      if (dialog.open) return;
      click();
      dialog.classList.toggle('from-pointer', e.detail !== 0);
      dialog.showModal();
      dialog.scrollTop = 0;
    };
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
