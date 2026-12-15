import { DRAW_SIZE, quote, STAKES, STARTING_POINTS } from '../economy/types';
import { RULES } from '../league/types';
import { TIERS } from '../loot/catalog';
import { PROTECTED, RULES as LOOT, tierChance } from '../loot/rewards';

// Keep the numbers on the guide and the choices in the lobby in sync.
function stakes(): string {
  return STAKES.filter(stake => stake > 0).map(stake => {
    const { pot, payout, threshold } = quote(stake);
    const odds = (100 * threshold / DRAW_SIZE).toFixed(2);
    return `<dt>${stake} each</dt><dd>${pot} pot · ${payout} payout
      (<strong class="bf-gain">+${payout - stake}</strong> net) · ${odds}% jackpot on a win (roll below ${threshold})</dd>`;
  }).join('');
}

function drops(): string {
  return TIERS.map(tier => {
    const { clothes, bonus, refund, price } = LOOT[tier];
    return `<dt>${tier[0].toUpperCase() + tier.slice(1)} · ${(100 * tierChance(tier)).toFixed(2)}%</dt>
      <dd>${clothes} item · ${bonus}% chance of a weapon skin.
      Duplicate <strong class="bf-gain">+${refund} shards</strong> · Unlock <strong class="bf-cost">${price} shards</strong></dd>`;
  }).join('');
}

export function socialDocs(): string {
  return `<section><h3>Profiles &amp; clans</h3>
    <p>Secret League ranks factions from fewest to most season points, skipping zero. Their top eligible players win 600, 300 and 100 Gems. You compete where you scored most. The overall leader earns another 250 Gems. Room matches, invites and bots award no cups.</p>
    <p>Open Profile &amp; clans from the menu to rename your fighter, see sealed duel results and recent fights. This browser saves access to your profile.</p></section>
    <section><h3>Clans</h3>
    <p>Create a clan or join one with fewer than ${RULES.seats} members. The last member to leave closes it. Select a clan to see its members.</p></section>
    <section id="chests"><h3>Chests &amp; shards</h3>
    <p>Finish all six rounds for one chest plus one per round won, up to five. In a Zama bot match one slot is reserved for a private weakness hit. Your first chest is legendary.</p>
    <p>Open chests from Collection or results. Duplicates turn into <strong class="bf-gain">shards</strong>. In Customize, preview locked gear and select Get to see the price before unlocking it.</p>
    <details><summary>Standard drops &amp; unlock prices</summary>
      <p>Keep the better of two rolls. One clothing item matches the chest tier, as does any bonus skin. That makes one or two items per chest.</p>
      <dl>${drops()}</dl>
      <p>The first ${PROTECTED} openings favor unowned items when available. Each duplicate pays shards at the item’s own rarity.</p>
    </details>
    <details><summary>Private draws on Sepolia</summary>
      <p>With a private deal, the first chest of each match contains a legendary skin selected through Zama FHE. A privately verified KO that hits a hidden weakness can grant one bonus chest per match with a guaranteed skin.</p>
      <p>Clothing always rolls locally. Practice and room duels use local drops. A private draw can still give a duplicate.</p>
    </details>
    <details><summary>Customize your fighter</summary>
      <p>Owned items equip immediately. Pick the first swatch to restore original colors. Random shuffles unlocked gear and keeps your weapon skin. Move the pointer to aim in the preview, or tap to jump.</p>
      <p>Gear only changes appearance. This browser stores your outfit, collection, pending chests and shards. Clearing site data removes them.</p>
    </details></section>
    <section><h3>Room credits</h3>
    <p>You start with ${STARTING_POINTS.toLocaleString('en-US')} play credits. They have no cash value. Room rolls are separate from the Jackpot preview. To stake credits, both rivals must choose the same amount and press Ready. Rematches, different choices and insufficient balances mean free play.</p>
    <details><summary>Room stakes, refunds &amp; jackpot odds</summary>
      <p>A draw or void returns both stakes. Forfeit after round one and your rival gets the entire pot without a jackpot roll.</p>
      <p>After a decisive six-round match, the winner receives 97% of the pot. The jackpot, fighter pool and clan pool get 1% each. The winner gets one server roll from 0 to ${(DRAW_SIZE - 1).toLocaleString('en-US')}.</p>
      <dl>${stakes()}</dl>
      <p>See your balance and recent rolls on your own profile in Profile &amp; clans.</p>
    </details>
</section>
    <section><h3>Mission Cup · Sepolia</h3>
    <p>When this optional event is open, each fighter’s best encrypted mission score contributes to their clan. The Cup reveals the winning clan or a draw. Room duels and bots do not count.</p>
    <details><summary>Enter a score</summary>
      <p>Both players must be on different Cup rosters. Use a settled D5 PvP match created during the event with the private score breakdown available.</p>
      <p>On the results of a settled D5 match, enter the match number and check the wallet used to play. Confirming shares your encrypted score with the Cup. Your wallet and match number are public. Entry may require two Sepolia transactions using test ETH. Each player can submit a match once.</p>
    </details>
    <details><summary>Sealed jackpot</summary>
      <p>Where available, this event uses separate tournament credits with no cash value. Balances, wallets and stakes are public. Checking a duel or its roll is free. Each wallet-confirmed change requires one Sepolia transaction using test ETH.</p>
      <p>Seat A can offer or cancel a stake. Seat B must accept before joining. Each pair can accept three stakes per UTC day, including later refunds. A draw or aborted match refunds both players and keeps the roll private.</p>
      <p>After a win, Resolve pays 97%, reserves 1% for the jackpot and sends 2% to the Cup. Prove roll checks the sealed draw against the same odds as room duels. A missed jackpot rolls forward.</p>
      <p>Once the Cup and all duels settle, the champion roster can claim the pool and any leftover jackpot. A tied Cup splits it across all rosters.</p>
    </details></section>`;
}
