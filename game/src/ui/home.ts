// A mode change never starts a match. The two Play buttons keep the existing solo
// and ranked handlers, including the explicit Sepolia opt-in and the offline guard.
export function initHome(click: () => void): void {
  const home = document.querySelector<HTMLElement>('#screen-start')!;
  const button = (id: string) => home.querySelector<HTMLButtonElement>('#' + id)!;
  const mode = button('choose-mode');
  const solo = button('choose-solo');
  const ranked = button('choose-ranked');
  const difficulty = home.querySelector<HTMLSelectElement>('#difficulty')!;
  const modes = home.querySelector<HTMLDialogElement>('#home-modes')!;

  function chooseRanked(yes: boolean) {
    if (yes && (ranked.hidden || button('btn-ranked').hidden)) return;
    home.classList.toggle('ranked-ready', yes);
    solo.setAttribute('aria-pressed', String(!yes));
    ranked.setAttribute('aria-pressed', String(yes));
    home.querySelector('#mode-name')!.textContent = yes ? 'RANKED' : solo.textContent;
    home.querySelector('#mode-detail')!.textContent = yes ? '1v1' : difficulty.selectedOptions[0].text;
    mode.dataset.bfTip = yes ? 'Change mode' : 'Change mode or difficulty';
    modes.close();
    click();
  }
  solo.onclick = () => chooseRanked(false);
  ranked.onclick = () => chooseRanked(true);
  difficulty.onchange = () => chooseRanked(false);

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
      } else if (!e.target.closest('[data-dismiss], #bf-guide, #btn-join-code, #btn-friend, .collection-choices button')) return;
      // Close before the destination opens so the browser restores the right focus on Back.
      dialog.close();
      if (e.target === dialog || e.target.closest('[data-dismiss]')) click();
    }, true);
  }
}
