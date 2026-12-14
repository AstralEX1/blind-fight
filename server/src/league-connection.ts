import { randomBytes } from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { fromHex } from '../../game/src/net/sign';
import { identityMessage } from '../../game/src/league/identity';
import type { LeagueRequest, LeagueReply } from '../../game/src/league/types';
import { League, LeagueError } from './league';

// Challenge and authenticated identity are bound to exactly one connection.
export class LeagueConnection {
  player: number | null = null;
  private nonce = '';
  private used = false;
  private answered = '';
  constructor(private league: League, private send: (reply: LeagueReply) => void) {}

  handle(msg: LeagueRequest): void {
    try {
      if (msg.t === 'identify' && !this.nonce && !this.player) {
        this.nonce = randomBytes(32).toString('hex');
        return this.send({ t: 'challenge', nonce: this.nonce });
      }
      if (msg.t === 'proof' && this.nonce && !this.player) {
        const nonce = this.nonce;
        this.nonce = '';
        if (typeof msg.publicKey === 'string' && /^0x0[23][a-f0-9]{64}$/.test(msg.publicKey) &&
            typeof msg.signature === 'string' && /^0x[a-f0-9]{128}$/.test(msg.signature) &&
            secp256k1.verify(fromHex(msg.signature), identityMessage(nonce), fromHex(msg.publicKey))) {
          this.player = this.league.identify(msg.publicKey);
          this.answered = nonce; // a wallet link on this connection must sign this same fresh nonce
          return;
        }
      }
      if (msg.t === 'league' && this.player && !this.used) {
        this.used = true;
        return this.send({ t: 'league', board: this.league.request(this.player, msg.action, this.answered) });
      }
      throw new LeagueError('Reconnect to your fighter profile.');
    } catch (error) {
      this.send({ t: 'league-error', message: error instanceof LeagueError ? error.message : 'League unavailable. Please try again.' });
    }
  }
}
