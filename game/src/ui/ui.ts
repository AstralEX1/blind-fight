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
        dot.className = 'pip' + (i < rounds[p] ? ' won' : '');
        el.appendChild(dot);
      }
      const b = $(`#battle-${p}`);
      b.innerHTML = '';
      for (let i = 0; i < rules.battlesPerRound; i++) {
        const dot = document.createElement('span');
        dot.className = 'mini' + (i < battle[p] ? ' won' : '');
        b.appendChild(dot);
      }
    }
    $('#hud').hidden = false;
  }

  showPick(cards: Card[], color: string, title = 'PICK A CARD'): void {
    const root = $('#screen-pick');
    root.style.setProperty('--team', color);
    $('#pick-title').textContent = title;
    const row = $('#pick-row');
    row.innerHTML = '';
    cards.forEach((card, i) => {
      const el = document.createElement('button');
      el.className = `card cat-${card.category}`;
      el.style.animationDelay = `${i * 70}ms`;
      el.innerHTML = `
        <div class="card-art"><img src="${card.icon}" alt="" /></div>
        <div class="card-name">${card.name}</div>
        <div class="card-desc">${card.description}</div>
        <ul class="card-lines">${card.lines
          .map((l) => `<li class="${l.good ? 'good' : 'bad'}">${l.text}</li>`)
          .join('')}</ul>
        <div class="card-rarity">${card.rarity}</div>`;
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
    $('#pick-row').innerHTML = '<div class="card card-back"></div>';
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
