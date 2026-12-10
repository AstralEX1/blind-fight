import { Difficulty } from '../sim/bot';
import { Card } from '../sim/cards';

// DOM overlay: start screen, score pips, card pick, match over. Plain DOM keeps text sharp.

interface Handlers {
  onStart(): void;
  onPick(card: Card): void;
  onRematch(): void;
  sound(name: string): void;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

export class Ui {
  private stake = false;
  private bannerT = 0;

  constructor(private h: Handlers) {
    $('#btn-play').addEventListener('click', () => {
      h.sound('ui_click');
      $('#screen-start').hidden = true;
      h.onStart();
    });
    $('#stake-toggle').addEventListener('click', () => {
      this.stake = !this.stake;
      h.sound('ui_click');
      $('#stake-toggle').classList.toggle('on', this.stake);
      $('#stake-toggle').setAttribute('aria-pressed', String(this.stake));
      $('#stake-label').textContent = this.stake ? 'Stake 10' : 'No stake';
    });
    $('#btn-rematch').addEventListener('click', () => {
      h.sound('ui_click');
      $('#screen-over').hidden = true;
      h.onRematch();
    });
  }

  /** Bot difficulty chosen on the start screen (default easy). */
  difficulty(): Difficulty {
    return ($('#difficulty') as unknown as HTMLSelectElement).value as Difficulty;
  }

  showStart(): void {
    $('#screen-start').hidden = false;
  }

  setScore(rounds: number[], battle: number[], rules: { battlesPerRound: number; roundsToWin: number }): void {
    for (const p of [0, 1]) {
      const el = $(`#score-${p}`);
      el.innerHTML = '';
      for (let i = 0; i < rules.roundsToWin; i++) {
        const dot = document.createElement('span');
        dot.className = 'dot' + (i < rounds[p] ? ' won' : i === rounds[p] && battle[p] > 0 ? ' half' : '');
        el.appendChild(dot);
      }
    }
    $('#hud').hidden = false;
  }

  /** World banner (research/13): world number, name and its one new mechanic, shown when a match enters a world. */
  showWorld(n: number, name: string, line: string, color: string): void {
    const el = $('#world-banner');
    $('#wb-tag').textContent = `WORLD ${n}`;
    $('#wb-name').textContent = name;
    $('#wb-line').textContent = line;
    el.style.setProperty('--wc', color);
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('show');
    clearTimeout(this.bannerT);
    this.bannerT = window.setTimeout(() => { el.hidden = true; }, 2600);
  }

  /** Small world label in the HUD (top centre). */
  setWorld(n: number, name: string, color: string): void {
    const el = $('#world-chip');
    el.textContent = `${n} · ${name}`;
    el.style.setProperty('--wc', color);
  }

  /** ROUNDS picked-card chips: two-letter code per picked card, one row per player. */
  setChips(picked: Card[][]): void {
    for (const p of [0, 1]) {
      const el = $(`#chips-${p}`);
      el.innerHTML = picked[p].map((c) => `<span class="chip" title="${c.name}">${c.name.slice(0, 2)}</span>`).join('');
    }
  }

  /** Card slots on the 1280x720 stage (research/08 item 9): centre x, centre y, rotation in degrees. */
  private static SLOTS: [number, number, number][] = [[145, 448, -12], [378, 315, -6], [628, 258, 0], [880, 310, 6], [1112, 435, 10]];
  private static PICK: Record<number, number[]> = { 2: [1, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4] };

  private fitStage(): void {
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    $('#pick-row').style.setProperty('--s', String(s));
  }

  showPick(cards: Card[], color: string, title = 'PICK A CARD'): void {
    const root = $('#screen-pick');
    root.style.setProperty('--team', color);
    $('#pick-title').textContent = title;
    this.fitStage();
    const row = $('#pick-row');
    row.innerHTML = '';
    const slots = cards.length === 1 ? [[640, 380, 0] as [number, number, number]] : (Ui.PICK[cards.length] ?? [0, 1, 2, 3, 4]).map((i) => Ui.SLOTS[i]);
    cards.forEach((card, i) => {
      const el = document.createElement('button');
      const [x, y, r] = slots[i];
      el.className = `card r-${card.rarity.toLowerCase()}` + (cards.length === 1 ? ' lit' : '');
      el.style.cssText = `--x:${x}px;--y:${y}px;--r:${r}deg;animation-delay:${i * 70}ms`;
      const line = (t: string) => {
        const sp = t.indexOf(' ');
        return sp > 0 ? `<b>${t.slice(0, sp)}</b>${t.slice(sp + 1)}` : `<b>${t}</b>`;
      };
      el.innerHTML = `
        <div class="card-in" style="animation-delay:${i * 70}ms">
          <div class="card-title">${card.name}</div>
          <div class="card-face">
            <div class="card-art"><img src="${card.icon}" alt="" /></div>
            <div class="card-text">
              <div class="card-desc">${card.description}</div>
              <ul class="card-lines">${card.lines.map((l) => `<li class="${l.good ? 'good' : 'bad'}">${line(l.text)}</li>`).join('')}</ul>
            </div>
            <div class="card-tri"></div>
          </div>
        </div>`;
      el.addEventListener('mouseenter', () => this.h.sound('card_hover'));
      el.addEventListener('click', () => {
        el.classList.add('chosen');
        setTimeout(() => this.h.onPick(card), 260);
      }, { once: true });
      row.appendChild(el);
    });
    root.hidden = false;
  }

  showBotPicking(color: string): void {
    const root = $('#screen-pick');
    root.style.setProperty('--team', color);
    $('#pick-title').textContent = 'OPPONENT PICKS A CARD';
    this.fitStage();
    $('#pick-row').innerHTML = '<div class="card card-back lit" style="--x:640px;--y:380px;--r:0deg"><div class="card-in"><div class="card-face"></div></div></div>';
    root.hidden = false;
  }

  hidePick(): void {
    $('#screen-pick').hidden = true;
  }

  hurtFlash(): void {
    const el = $('#hurt');
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
  }

  showMatchOver(winner: number, name: string, color: string, picked: Card[][]): void {
    const root = $('#screen-over');
    root.style.setProperty('--team', color);
    $('#over-title').textContent = winner === 0 ? 'YOU WIN' : `${name} WINS`;
    $('#over-cards').textContent = picked[0].length ? `Your cards: ${picked[0].map((c) => c.name).join(', ')}` : '';
    root.hidden = false;
  }
}
