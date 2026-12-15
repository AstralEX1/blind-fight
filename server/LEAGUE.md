# League and clans

> **S6 Secret League (current).** Secret League on Sepolia is the only ranking. Classic, Ranked and FHE duel results
> no longer write cups, room standings, careers or clan contributions (`League.finish` returns `unranked/friendly`), and
> the monthly Cup rollover is off. Old cups, prizes, Solar Crown, clans, credits, chests and history stay readable;
> credit stakes still settle on the room winner. The sections below describe the retired ladder; its code path is kept
> only behind the test option `new League(file, clock, extend, { legacyRanking: true })`.
>
> - `src/secret-league.ts`: read-only JSON-RPC `eth_call` reader (env `SECRET_LEAGUE_ADDRESS`, `SECRET_LEAGUE_RPC`, fallback
>   `SEALED_RESULTS_RPC`), refreshed every 60 s, served at `GET /api/secret-league` → `{season, days, jackpot}`.
> - `src/gems.ts`: league action `{op:'wallet', address, signature, nonce}` links one burner per profile. The burner signs
>   (EIP-191) `BLIND FIGHT / secret league / wallet / v1 / <nonce>` where nonce is this connection's identity challenge.
>   After the season close the pure `jackpot()` (1,250 in-game Gems: factions with positive season points rank from lowest to highest, and the best player of
>   the 1st/2nd/3rd faction gets 600/300/100; a player counts for the faction where they scored most; 250 Top Overall; ties
>   split by floor; pick counts are info only) is written once to `gem_awards`; linked profiles get `gems.balance`, unlinked addresses collect on link.

Run `npm --prefix game run dev:pvp` from the repository root with the game and room dependencies installed. Open the displayed URL in two separate browser profiles or on two devices. Two tabs sharing the same storage share a fighter. Full offline practice at `?practice=1` never connects to the league.

## Retired room ladder

This section is history. None of it is a ranking in S6. Open **Menu → Profile & clans** or enter a room to register a device profile. The name is public and editable. The browser creates a separate local signing key for league challenges. The database maps the public key to the fighter. Clearing site data loses access to that profile. This version has no account recovery or wallet binding. A query-string multiplayer server override cannot receive a league signature for a different endpoint.

- **Fighters** lists the top 50 and lets you search all players by name, preserving global rank. Tap a player in either a ranking or a clan roster to see season stats, career record, best season cup total, awards and net cups contributed to the current clan this season. The bottom bar opens your own profile with name editing and your five latest ranked results. Other players cannot see your match history or account balances. The tier thresholds are 0, 30, 100, 250, 500 and 1,000 cups.
- **Clans** lets you start or join one open clan of up to 30 members. Select a clan to see members and banners. Anyone can leave. The last departure retires the clan. Past awards are archived against its permanent ID.
- **Ranked 1v1** looks for an eligible rival from a different clan or an independent fighter. No bot fills an empty queue. Refresh the leaderboard to see who is waiting in public matchmaking. Private invitations are excluded from this count. **Invite friend** can also earn cups. A match using two seats from the same profile, teammates, or an unauthenticated player is a friendly. After three ranked matches against one rival per UTC day, later games against that rival are friendlies.
- A win gives 10 cups, a loss costs up to 6, and a draw changes neither score. Both fighters and their starting clans score separately, with a floor of zero. Transferring clans never transfers old cups. A forfeit after at least one completed round can score if the remaining player committed the required picks. Earlier exits, two missing players or two invalid openings grant nothing. The room allows 30 seconds to reconnect or complete the final reveal.
- **Season** shows the monthly prize rules, previous winners and the Solar Crown equip control. Each month ends at 00:00 UTC on the first day of the next month. Matches count when the room decides them. The top 10 fighters with positive cups unlock the permanent crown, mantle and bracelets. The top three active clans with positive cups earn numbered banners. Ties use more wins, then fewer losses, then the earlier registration. Monthly cups and records reset. Membership, prizes and the five recent results remain available.

## FHE duels

In S6 a verified FHE duel earns no cups; the checks below still run for its receipt. The production build enables a separate **FHE Duel** invitation on the existing D5 contract. Both seats must confirm. The normal eligibility and pair rules apply. These games never reserve credits. The server authenticates each browser profile and verifies a fresh signed challenge from the matching game account. A missing profile or ineligible pair can still play for a friendly result.

After six signed reports the server stores public evidence in SQLite. It checks the D5 version, ordered players, creation after the room checkpoint, seed, six report hashes, verdict, successful receipt and canonical blocks with a successor. It retries incomplete history for up to two hours. Unverifiable results earn no cups. Each game has one stable award key even across a restart. Daily limits and the season use the time the server verifies the result, with the clan recorded at match start. The operator trusts the configured RPC and its chain view. Two confirmations can still be reorganized.

## Room credits

New profiles receive 1,000 play credits. They have no cash value. Free is the default. Players can choose 50, 100 or 200 credits each. A reservation requires two eligible profiles, the same choice and confirmation from both players. A replacement opponent has to confirm again. A rematch starts free.

For a complete win at 100 each, the winner receives 194 credits from the pot, a net gain of 94. The credit jackpot (not the Secret League Gem jackpot), fighter pool and clan pool receive 2 credits each. The room server draws the winner's credit jackpot roll. Draws and void games refund the stakes. A qualifying forfeit awards the pot without a fee or roll. Cup points are independent of credit amounts. Room balances and history share the league database.

## Optional tournament integrations

Keep `VITE_DUEL_ARENA` and `VITE_MISSION_CUP` unset. The current client can show historical Sepolia examples through `?duel=10` and `?duel=8`. These pages require no wallet. Ordinary room play uses server scoring and creates no Sepolia transaction. The separate encrypted tournament would require compatible deployed contracts and settled on-chain PvP matches. Its contracts and deployment steps are outside this release.

## Operations

Run a single room process on Node.js 22.13 or newer. It owns the in-memory rooms and one SQLite database. Local runs use `league.sqlite` in the process working directory. Set `LEAGUE_DB` to a persistent absolute path in production. The production room process needs a writable state directory for `/var/lib/blind-fight-rooms/league.sqlite`. Preserve the database through releases. Use a consistent SQLite backup or stop the service before copying the database and journals together. Keep this private data outside the web root.

On first start the profile upgrade reconstructs career totals from the existing ranked activity in one transaction. Older clan receipts contain only a name. Where that name belonged to several clans, the profile labels the contribution as partial and skips ambiguous rows. New records use the starting clan ID.

The server generates a unique fixture at match start. Clients cannot submit a winner or a cup balance. The room computes the result with its own kill reports and checked card commitments. Both balances, both clan contributions, the replay receipt and history commit together. The roster snapshot at start determines the clan beneficiaries. Month rollover, prize grants and the reset run in one transaction, with checks on startup, once a minute and on activity. Interrupted live matches cannot resume across a process restart. Browser profiles and daily pair limits cannot prevent coordinated play across multiple devices. Keep these rewards cosmetic.

## Verification

From the repository root run the local suites with no chain credentials.

```sh
npm --prefix server run typecheck
npm --prefix server test
npm --prefix game run typecheck
npm --prefix game run test:league
npm --prefix game run test:journey:pvp
```

The league browser suite creates an isolated database with synthetic accounts and advances a test season. Screenshots in `game/test-artifacts` are test evidence. No fixture accounts are added to a normal room server.
