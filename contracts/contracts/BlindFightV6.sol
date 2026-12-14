// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {CardTable} from "./CardTable.sol";

/// @notice Settlement hook of BlindFightV6 (implemented by SecretLeague). Called only for Bot matches, inside try.
interface ILeagueHook {
    /// @notice Credit the encrypted match total of `matchId` to `player` (seat A). `points` is granted for this tx only.
    function credit(address player, uint256 matchId, euint16 points) external;
}

/// @title BlindFight
/// @custom:version v6: league hook at settle
/// @notice Confidential Secret Build of a 1v1 shooter match: every card deal is drawn with FHE.rand at match
///         start; Vulnerability, Mission and Intrigue stay encrypted and are scored against public kill facts;
///         only the match outcome is made public and verified with the KMS signatures.
/// @dev    Design and ACL matrix: docs/DESIGN.md. The owner can only set the league hook (docs/LEAGUE.md).
///         No proxy, no admin path to any ciphertext.
///         No ciphertext value drives a branch, a revert, a loop bound or an event field.
contract BlindFightV6 is ZamaEthereumConfig, EIP712 {
    // ---------------------------------------------------------------- constants
    uint8 public constant RULESET_VERSION = 5;
    uint8 public constant LEAGUE_HOOK_VERSION = 1;
    /// @notice Gas requested for the league callback. settle reverts if less is available, so a gas estimate
    ///         includes the full request. League credit is still verified separately (SecretLeague.rated).
    /// @dev First credit creates six totals and nine ACL grants. Under EIP-8037 the new slots alone cost
    ///      1,468,800 gas, before execution. Check the full path with scripts/league-replay.ts.
    uint256 public constant LEAGUE_GAS = 3_000_000;
    /// @dev EIP-150 needs 47,620 extra to forward 3M. Leave room for the call and catch too.
    uint256 internal constant LEAGUE_GAS_RESERVE = 100_000;
    uint8 public constant ROUNDS = 6;
    uint8 public constant MAX_KILLS = CardTable.MAX_KILLS; // cards.json killFactEncoding (S5)
    uint8 public constant NONE = 255;
    uint64 public constant LOCK_WINDOW = 120;
    uint64 public constant REPORT_WINDOW = 600;
    uint64 public constant JOIN_WINDOW = 600;

    // Intrigue rule kinds (scripts/gen-cards.ts KINDS; cards.json scoreFormula)
    uint8 internal constant K_COMEBACK = 1;
    uint8 internal constant K_INSURANCE = 2;
    uint8 internal constant K_ALL_IN = 3;
    uint8 internal constant K_SABOTAGE = 4;
    uint8 internal constant K_FINAL_BLOW = 5;
    uint8 internal constant K_BOUNTY = 6;
    uint8 internal constant K_CLEAN_SHEET = 7;
    uint8 internal constant K_JACKPOT = 8;
    uint16 internal constant KILLER_BIT = 0x8000; // kill word (docs/WIRE.md): facts | selfOut << 14 | killerSeat << 15
    uint16 internal constant SELF_OUT_BIT = 0x4000;

    // privateDraws: two 12-bit Vulnerability draws, three 2-bit draws (M1, M2, I), then Jackpot bits.
    uint8 internal constant PD_BOT_VULN_2 = 12;
    uint8 internal constant PD_BOT_MISSION_1 = 24;
    uint8 internal constant PD_BOT_MISSION_2 = 26;
    uint8 internal constant PD_BOT_INTRIGUE = 28;
    uint8 internal constant PD_JACKPOT_COIN = 30;

    bytes32 public constant REPORT_TYPEHASH =
        keccak256("FightReport(uint256 matchId,uint8 round,uint8 winner,bytes32 killsHash)");

    enum Mode {
        None,
        Bot,
        PvP
    }
    enum Phase {
        None,
        WaitingForB,
        Active,
        Finalized,
        Settled,
        Aborted
    }

    struct SeatState {
        euint8[5] pad; // round order: 1, 2, 4, 5, 6
        euint8 firstVulnCard;
        euint8 firstMissionCard;
        euint8 vulnCard;
        euint32 vulnProps; // kill-fact mask
        euint8 missionCard;
        euint32 missionProps; // kill-fact mask | catalog style << 16
        euint8 intrigueCard;
        euint32 intrigueProps; // rule kind
        euint8 hitsOn; // foe kills that matched this seat's Vulnerability
        euint8 missionKills; // this seat's kills (from round 2) that matched its Mission
        euint8 missionKillsBeforeR6; // snapshot at the start of the fight-6 report (All In window)
        // prepared score inputs (prepareScore, after the Intrigue draft)
        ebool insurance;
        ebool allIn;
        ebool sabotage;
        euint16 perHit;
        euint16 comebackAmt;
        euint16 finalBlowAmt;
        euint16 cleanSheetAmt;
        euint16 safetyNetAmt; // Reserved for storage layout compatibility. D5 does not deal kind 9.
        euint16 jackpotAmt;
        // final breakdown (finalize)
        euint8 paidHitsOn; // hits on this seat's Vulnerability that pay the foe (after Insurance)
        euint16 vulnPts; // points from the foe's Vulnerability
        euint16 missionPts;
        euint16 bonus;
        euint16 total;
        // PvP lock of the open secret draft
        bool locked;
        uint8 masked;
        bool disclosed;
    }

    struct Match {
        Mode mode;
        Phase phase;
        uint8 reportsDone;
        uint8 drafted; // bit r = secret draft of round r resolved
        uint8 lastKiller; // 0, 1, or 2 = none
        uint8 round6Winner; // 0, 1, or 2 = none (tie-break)
        bool dealsPublished;
        bool scorePrepared;
        bool breakdownDisclosed;
        uint8 outcome;
        uint8[2] wins;
        uint32 publicSeedClear;
        uint64 openedAt;
        address[2] seat;
        euint32 publicSeed;
        euint32 secretSeed;
        euint32 privateDraws;
        euint8 outcomeHandle;
    }

    uint256 public matchCount;
    mapping(uint256 => Match) internal _m;
    mapping(uint256 => SeatState[2]) internal _s;
    mapping(uint256 => mapping(uint8 => euint8[2])) internal _hint; // match => round => seat
    mapping(bytes32 => bool) public usedPad;
    /// @notice Admin power: setLeague only. No path to any ciphertext.
    address public immutable owner;
    /// @notice Recipient of the Bot settlement callback (SecretLeague); address(0) = none.
    address public league;

    // ---------------------------------------------------------------- events
    event MatchCreated(uint256 indexed id, Mode mode, address indexed seatA, address indexed seatB);
    event MatchJoined(uint256 indexed id, address indexed seatB);
    event PickLocked(uint256 indexed id, uint8 round, uint8 seat);
    event DraftResolved(uint256 indexed id, uint8 round);
    event ReportAccepted(uint256 indexed id, uint8 round, uint8 winner, bytes32 killsHash);
    event ScorePrepared(uint256 indexed id);
    event MatchFinalized(uint256 indexed id, bytes32 outcomeHandle);
    event BreakdownDisclosed(uint256 indexed id);
    event PublicDealsPublished(uint256 indexed id, uint32 seed);
    event MatchSettled(uint256 indexed id, uint8 outcome, address winner);
    event MatchAborted(uint256 indexed id);
    event SeatDisclosed(uint256 indexed id, uint8 seat);
    /// @notice The settlement callback recipient changed.
    event LeagueSet(address league);
    /// @notice Match `id` settled, but the league callback reverted: no league credit.
    event LeagueCreditFailed(uint256 indexed id);

    // ---------------------------------------------------------------- errors
    error UnknownMatch();
    error BadPhase();
    error BadMode();
    error NotSeat();
    error BadRound();
    error AlreadyDone();
    error NotReady();
    error PadReused();
    error DeadlinePassed();
    error DeadlineNotPassed();
    error BadReport();
    error BadSignature();
    error BadValue();
    error NotOwner();

    constructor() EIP712("BlindFight", "1") {
        owner = msg.sender;
    }

    /// @notice Owner only: select the contract that receives Bot settlement callbacks; address(0) disables them.
    function setLeague(address newLeague) external {
        if (msg.sender != owner) revert NotOwner();
        league = newLeague;
        emit LeagueSet(newLeague);
    }

    // ================================================================ setup

    /// @notice Bot match. Seat A = caller (burner key), seat B = bot (address(0), never granted anything).
    function createBotMatch(externalEuint8[5] calldata pads, bytes calldata proof) external returns (uint256 id) {
        id = ++matchCount;
        Match storage m = _m[id];
        m.mode = Mode.Bot;
        m.seat[0] = msg.sender;
        _importPads(_s[id][0], pads, proof);
        _deal(m, id);
        emit MatchCreated(id, Mode.Bot, msg.sender, address(0));
    }

    /// @notice PvP match. Seat B must call joinPvP; the deal is drawn only when both seats are bound.
    function createPvP(address seatB, externalEuint8[5] calldata pads, bytes calldata proof) external returns (uint256 id) {
        if (seatB == address(0) || seatB == msg.sender) revert BadValue();
        id = ++matchCount;
        Match storage m = _m[id];
        m.mode = Mode.PvP;
        m.phase = Phase.WaitingForB;
        m.seat[0] = msg.sender;
        m.seat[1] = seatB;
        m.openedAt = uint64(block.timestamp);
        _importPads(_s[id][0], pads, proof);
        emit MatchCreated(id, Mode.PvP, msg.sender, seatB);
    }

    function joinPvP(uint256 id, externalEuint8[5] calldata pads, bytes calldata proof) external {
        Match storage m = _match(id);
        if (m.phase != Phase.WaitingForB) revert BadPhase();
        if (msg.sender != m.seat[1]) revert NotSeat();
        if (block.timestamp > m.openedAt + JOIN_WINDOW) revert DeadlinePassed();
        _importPads(_s[id][1], pads, proof);
        _deal(m, id);
        emit MatchJoined(id, msg.sender);
    }

    function _importPads(SeatState storage st, externalEuint8[5] calldata pads, bytes calldata proof) internal {
        // S10: an empty proof would accept the zero sentinel or any euint8 already allowed to the sender.
        if (proof.length == 0) revert BadValue();
        for (uint256 d = 0; d < 5; d++) {
            bytes32 h = externalEuint8.unwrap(pads[d]);
            if (h == bytes32(0)) revert BadValue();
            if (usedPad[h]) revert PadReused();
            usedPad[h] = true;
            euint8 p = FHE.fromExternal(pads[d], proof);
            FHE.allowThis(p);
            FHE.allow(p, msg.sender);
            st.pad[d] = p;
        }
    }

    /// @dev All random draws of the match, in one transaction (docs/DESIGN.md section 3.1).
    function _deal(Match storage m, uint256 id) internal {
        m.phase = Phase.Active;
        m.lastKiller = 2;
        m.round6Winner = 2;
        m.openedAt = uint64(block.timestamp);

        euint32 pub = FHE.randEuint32();
        FHE.allowThis(pub);
        FHE.makePubliclyDecryptable(pub);
        m.publicSeed = pub;

        euint32 sec = FHE.randEuint32();
        FHE.allowThis(sec);
        FHE.allow(sec, m.seat[0]);
        if (m.mode == Mode.PvP) FHE.allow(sec, m.seat[1]);
        m.secretSeed = sec;

        euint32 pd = FHE.randEuint32();
        FHE.allowThis(pd);
        m.privateDraws = pd;

        // Counters start as real encrypted zeros, so every later grant or disclosure acts on a stored handle.
        for (uint8 st = 0; st < 2; st++) {
            euint8 z = FHE.asEuint8(0);
            FHE.allowThis(z);
            _s[id][st].hitsOn = z;
            _s[id][st].missionKills = z;
        }
        id; // silence
    }

    // ================================================================ secret drafts

    /// @notice Bot mode: the human's pick for a secret draft (round 1, 2, 4, 5 or 6). `masked = (slot - pad) mod 256`.
    function draft(uint256 id, uint8 round, uint8 masked) external {
        Match storage m = _match(id);
        if (m.mode != Mode.Bot) revert BadMode();
        if (msg.sender != m.seat[0]) revert NotSeat();
        _checkDraftOpen(m, round);
        uint8 d = _draftIndex(round);
        SeatState[2] storage ss = _s[id];
        euint8 slotA = _unmask(ss[0].pad[d], masked);
        euint8 slotB = _botPick(m, round);
        _resolve(m, id, round, slotA, slotB);
    }

    /// @notice PvP: lock this seat's masked pick for rounds 1, 2, 4, 5 or 6. The second lock resolves the draft.
    function lockPick(uint256 id, uint8 round, uint8 masked) external {
        Match storage m = _match(id);
        if (m.mode != Mode.PvP) revert BadMode();
        _checkDraftOpen(m, round);
        if (block.timestamp > m.openedAt + LOCK_WINDOW) revert DeadlinePassed();
        uint8 seat = _seatOf(m, msg.sender);
        SeatState[2] storage ss = _s[id];
        if (ss[seat].locked) revert AlreadyDone();
        ss[seat].locked = true;
        ss[seat].masked = masked;
        emit PickLocked(id, round, seat);
        if (ss[1 - seat].locked) _resolvePvP(m, id, round, false);
    }

    /// @notice PvP: after the lock window anyone may resolve; a missing pick becomes a sealed random pick.
    function forceLock(uint256 id, uint8 round) external {
        Match storage m = _match(id);
        if (m.mode != Mode.PvP) revert BadMode();
        _checkDraftOpen(m, round);
        if (block.timestamp <= m.openedAt + LOCK_WINDOW) revert DeadlineNotPassed();
        // R2-6: after the report window only abort is valid; a forced draft must not revive a stalled match.
        if (block.timestamp > m.openedAt + REPORT_WINDOW) revert DeadlinePassed();
        _resolvePvP(m, id, round, true);
    }

    function _resolvePvP(Match storage m, uint256 id, uint8 round, bool forced) internal {
        SeatState[2] storage ss = _s[id];
        uint8 d = _draftIndex(round);
        euint8[2] memory slot;
        for (uint8 s = 0; s < 2; s++) {
            if (ss[s].locked) slot[s] = _unmask(ss[s].pad[d], ss[s].masked);
            else if (forced) slot[s] = _isVulnerability(round) ? _mod3(FHE.randEuint16()) : FHE.randEuint8(4);
            else revert NotReady();
            ss[s].locked = false;
            ss[s].masked = 0;
        }
        _resolve(m, id, round, slot[0], slot[1]);
    }

    function _checkDraftOpen(Match storage m, uint8 round) internal view {
        if (m.phase != Phase.Active) revert BadPhase();
        if (!_isSecretRound(round)) revert BadRound();
        if (m.reportsDone != round - 1) revert BadRound();
        if (m.drafted & (uint8(1) << round) != 0) revert AlreadyDone();
    }

    function _unmask(euint8 pad, uint8 masked) internal returns (euint8) {
        return FHE.and(FHE.add(pad, masked), uint8(3));
    }

    function _botPick(Match storage m, uint8 round) internal returns (euint8) {
        if (_isVulnerability(round)) {
            euint32 draw = round == 1 ? m.privateDraws : FHE.shr(m.privateDraws, PD_BOT_VULN_2);
            return _mod3(FHE.and(FHE.asEuint16(draw), uint16(4095)));
        }
        uint8 off = round == 2 ? PD_BOT_MISSION_1 : (round == 5 ? PD_BOT_MISSION_2 : PD_BOT_INTRIGUE);
        return _bits(m.privateDraws, off, 3);
    }

    /// @dev Map 12 or 16 uniform bits to three slots; the bias is at most 1/4096.
    function _mod3(euint16 x) internal returns (euint8) {
        return FHE.asEuint8(FHE.rem(x, uint16(3)));
    }

    function _resolve(Match storage m, uint256 id, uint8 round, euint8 slotA, euint8 slotB) internal {
        uint8 category = _isVulnerability(round) ? 0 : (round == ROUNDS ? 2 : 1);
        (euint8 r, euint8 step, euint8 x) = _dealKey(m.secretSeed, category);
        euint32[8] memory table = _dealTable(category);
        euint8[2] memory slots = [slotA, slotB];
        for (uint8 s = 0; s < 2; s++) {
            euint8 slot = slots[s];
            // Bot Vulnerabilities already come from _mod3. A human's unmasked slot can still be 3.
            if (category == 0 && _isHuman(m, s)) slot = FHE.select(FHE.eq(slot, uint8(3)), FHE.asEuint8(0), slot);
            if (round == 4) slot = FHE.add(slot, uint8(3));
            if (round == 5) slot = FHE.add(slot, uint8(4));
            euint8 card = _cardAt(r, step, x, slot);
            // Equal picks must not share a handle across seats with different decryption permissions.
            if (s == 1) card = FHE.add(card, uint8(0));
            FHE.allowThis(card);
            if (_isHuman(m, s)) FHE.allow(card, m.seat[s]);
            _setCard(_s[id][s], round, category, card, table);
        }
        m.drafted |= uint8(1) << round;
        m.openedAt = uint64(block.timestamp);
        emit DraftResolved(id, round);
    }

    function _setCard(
        SeatState storage st,
        uint8 round,
        uint8 category,
        euint8 card,
        euint32[8] memory table
    ) internal {
        if (category == 0) {
            if (round == 1) st.firstVulnCard = card;
            st.vulnCard = card;
            st.vulnProps = _lookup8(card, table);
            FHE.allowThis(st.vulnProps);
        } else if (category == 1) {
            if (round == 2) st.firstMissionCard = card;
            st.missionCard = card;
            st.missionProps = _lookup8(card, table);
            FHE.allowThis(st.missionProps);
        } else {
            st.intrigueCard = card;
            // gen-cards.ts enforces D5 kinds 1..8 in index order. Keep the private euint32 view type.
            st.intrigueProps = FHE.asEuint32(FHE.add(card, uint8(1)));
            FHE.allowThis(st.intrigueProps);
        }
    }

    // ================================================================ fight reports

    /// @notice Report of one fight. Kill word (cards.json killFactEncoding): uint16 = facts | killerSeat << 15;
    ///         the victim is the other seat. facts == 0 = a self-kill or self-out: no secret card counts it.
    ///         Bot mode: only seat A, no signatures (browser-attested practice). PvP: anyone submits with
    ///         EIP-712 signatures of both seats.
    function report(
        uint256 id,
        uint8 round,
        uint8 winner,
        uint16[] calldata kills,
        bytes calldata sigA,
        bytes calldata sigB
    ) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Active) revert BadPhase();
        if (round != m.reportsDone + 1 || round > ROUNDS) revert BadRound();
        if (_isSecretRound(round) && (m.drafted & (uint8(1) << round)) == 0) revert NotReady();
        if (winner > 2 || kills.length > MAX_KILLS) revert BadReport();
        bytes32 killsHash = keccak256(abi.encodePacked(kills));
        if (m.mode == Mode.Bot) {
            if (msg.sender != m.seat[0]) revert NotSeat();
        } else {
            // S5: after the report window only abort is valid, so a late report never races an abort.
            if (block.timestamp > m.openedAt + REPORT_WINDOW) revert DeadlinePassed();
            bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(REPORT_TYPEHASH, id, round, winner, killsHash)));
            if (ECDSA.recover(digest, sigA) != m.seat[0] || ECDSA.recover(digest, sigB) != m.seat[1]) {
                revert BadSignature();
            }
        }
        if (round == ROUNDS) {
            m.round6Winner = winner;
            // All In window: handle copy, no FHE op (the counter only grows).
            _s[id][0].missionKillsBeforeR6 = _s[id][0].missionKills;
            _s[id][1].missionKillsBeforeR6 = _s[id][1].missionKills;
        }
        _score(m, id, round, kills);
        if (winner < 2) m.wins[winner]++;
        m.reportsDone = round;
        m.openedAt = uint64(block.timestamp);
        emit ReportAccepted(id, round, winner, killsHash);
    }

    struct ScoreAcc {
        euint8[2] hint;
        bool[2] hasHint;
        bool[2] touchedV;
        bool[2] touchedK;
    }

    function _score(Match storage m, uint256 id, uint8 round, uint16[] calldata kills) internal {
        SeatState[2] storage ss = _s[id];
        ScoreAcc memory acc;
        for (uint256 k = 0; k < kills.length; k++) {
            _scoreKill(m, ss, acc, round, uint8(k), kills[k]);
        }
        for (uint8 s = 0; s < 2; s++) {
            if (acc.touchedV[s]) FHE.allowThis(ss[s].hitsOn);
            if (acc.touchedK[s]) FHE.allowThis(ss[s].missionKills);
            if (acc.hasHint[s]) {
                FHE.allowThis(acc.hint[s]);
                FHE.allow(acc.hint[s], m.seat[s]);
                _hint[id][round][s] = acc.hint[s];
            }
        }
    }

    /// @dev One kill record (docs/WIRE.md). Hint bit k (kill order) = this kill hit the foe's Vulnerability; only the
    ///      killer (a human seat) gets the hint. A self-out (bit 14, facts must be 0) counts for nothing, also not for
    ///      Final Blow. A credited kill with facts == 0 (a plain gunshot) moves lastKiller and matches no card.
    function _scoreKill(
        Match storage m,
        SeatState[2] storage ss,
        ScoreAcc memory acc,
        uint8 round,
        uint8 k,
        uint16 w
    ) internal {
        uint16 facts = w & ~(KILLER_BIT | SELF_OUT_BIT);
        if (facts & ~CardTable.FACT_MASK != 0) revert BadReport();
        if (w & SELF_OUT_BIT != 0) {
            if (facts != 0) revert BadReport();
            return;
        }
        uint8 killer = (w & KILLER_BIT) != 0 ? 1 : 0;
        m.lastKiller = killer;
        if (facts == 0) return;
        uint8 victim = 1 - killer;
        euint8 hitV = FHE.asEuint8(FHE.ne(FHE.and(ss[victim].vulnProps, uint32(facts)), uint32(0)));
        ss[victim].hitsOn = FHE.add(ss[victim].hitsOn, hitV);
        acc.touchedV[victim] = true;
        if (_isHuman(m, killer)) {
            euint8 bit = k == 0 ? hitV : FHE.shl(hitV, k);
            acc.hint[killer] = acc.hasHint[killer] ? FHE.or(acc.hint[killer], bit) : bit;
            acc.hasHint[killer] = true;
        }
        if (round >= 2) {
            // facts < 2^15, so the AND ignores the style bits (16-17) of the Mission word.
            ebool hitM = FHE.ne(FHE.and(ss[killer].missionProps, uint32(facts)), uint32(0));
            ss[killer].missionKills = FHE.add(ss[killer].missionKills, FHE.asEuint8(hitM));
            acc.touchedK[killer] = true;
        }
    }

    // ================================================================ scoring (cards.json scoring, CARDS.md 5.2)

    /// @notice Decode the Intrigue rules once the Intrigue draft is resolved (background tx during fight 6).
    function prepareScore(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Active) revert BadPhase();
        if (m.drafted & (uint8(1) << ROUNDS) == 0) revert NotReady();
        if (m.scorePrepared) revert AlreadyDone();
        m.scorePrepared = true;
        SeatState[2] storage ss = _s[id];
        euint16 zero = FHE.asEuint16(0);
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            euint8 kind = FHE.asEuint8(st.intrigueProps);
            st.insurance = _keepB(FHE.eq(kind, K_INSURANCE));
            st.allIn = _keepB(FHE.eq(kind, K_ALL_IN));
            st.sabotage = _keepB(FHE.eq(kind, K_SABOTAGE));
            st.perHit = _keep16(
                FHE.select(
                    FHE.eq(kind, K_BOUNTY),
                    FHE.asEuint16(CardTable.VULN_HIT + CardTable.BOUNTY_BONUS),
                    FHE.asEuint16(CardTable.VULN_HIT)
                )
            );
            st.comebackAmt = _keep16(FHE.select(FHE.eq(kind, K_COMEBACK), FHE.asEuint16(CardTable.COMEBACK), zero));
            st.finalBlowAmt = _keep16(
                FHE.select(FHE.eq(kind, K_FINAL_BLOW), FHE.asEuint16(CardTable.FINAL_BLOW), zero)
            );
            st.cleanSheetAmt = _keep16(
                FHE.select(FHE.eq(kind, K_CLEAN_SHEET), FHE.asEuint16(CardTable.CLEAN_SHEET), zero)
            );
            ebool coin = FHE.ne(_bits(m.privateDraws, PD_JACKPOT_COIN + s, 1), uint8(0));
            st.jackpotAmt = _keep16(
                FHE.select(FHE.and(FHE.eq(kind, K_JACKPOT), coin), FHE.asEuint16(CardTable.JACKPOT), zero)
            );
        }
        emit ScorePrepared(id);
    }

    /// @notice Compute the encrypted totals and the outcome handle (1 seat A wins, 2 seat B wins, 0 draw)
    ///         after fight 6. Tie-break (public): more round wins, then the winner of fight 6.
    function finalize(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Active) revert BadPhase();
        if (m.reportsDone != ROUNDS || !m.scorePrepared) revert NotReady();
        SeatState[2] storage ss = _s[id];
        euint16 zero = FHE.asEuint16(0);
        ebool[2] memory allInOk;
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            // Insurance: the first hit on my Vulnerability pays nothing.
            ebool cut = FHE.and(st.insurance, FHE.ne(st.hitsOn, uint8(0)));
            st.paidHitsOn = _keep8(FHE.sub(st.hitsOn, FHE.asEuint8(cut)));
            ebool scored = CardTable.ALL_IN_ROUND6_ONLY
                ? FHE.gt(st.missionKills, st.missionKillsBeforeR6)
                : FHE.ne(st.missionKills, uint8(0));
            allInOk[s] = FHE.and(st.allIn, scored);
        }
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            SeatState storage foe = ss[1 - s];
            st.vulnPts = _keep16(FHE.mul(FHE.asEuint16(foe.paidHitsOn), st.perHit));
            euint8 cap = FHE.select(
                foe.sabotage,
                FHE.asEuint8(uint8(CardTable.MISSION_CAP_SABOTAGED)),
                FHE.asEuint8(uint8(CardTable.MISSION_CAP))
            );
            euint8 paid = FHE.select(FHE.lt(st.missionKills, cap), st.missionKills, cap);
            euint16 perKill = FHE.select(
                allInOk[s],
                FHE.asEuint16(2 * CardTable.MISSION_KILL),
                FHE.asEuint16(CardTable.MISSION_KILL)
            );
            st.missionPts = _keep16(FHE.mul(FHE.asEuint16(paid), perKill));
            euint16 bonus = st.jackpotAmt;
            bonus = FHE.add(
                bonus, FHE.select(FHE.le(st.hitsOn, uint8(CardTable.CLEAN_SHEET_MAX_HITS)), st.cleanSheetAmt, zero)
            );
            // The foe held All In and did not score in its window: the penalty is paid to me.
            ebool foeFailed = FHE.and(foe.allIn, FHE.not(allInOk[1 - s]));
            bonus = FHE.add(bonus, FHE.select(foeFailed, FHE.asEuint16(CardTable.ALL_IN_FAIL), zero));
            if (m.wins[s] < m.wins[1 - s]) bonus = FHE.add(bonus, st.comebackAmt); // public condition
            if (m.lastKiller == s) bonus = FHE.add(bonus, st.finalBlowAmt); // public condition
            st.bonus = _keep16(bonus);
            st.total = _keep16(
                FHE.add(FHE.add(FHE.add(st.vulnPts, st.missionPts), bonus), CardTable.ROUND_WIN * m.wins[s])
            );
        }
        uint8 tie = m.wins[0] > m.wins[1]
            ? 1
            : (m.wins[1] > m.wins[0] ? 2 : (m.round6Winner < 2 ? m.round6Winner + 1 : 0));
        euint8 outcome = _outcome(ss[0].total, ss[1].total, tie);
        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);
        m.outcomeHandle = outcome;
        m.phase = Phase.Finalized;
        emit MatchFinalized(id, euint8.unwrap(outcome));
    }

    /// @dev The tie-breaker is public. A second encrypted comparison is needed only for a possible draw.
    function _outcome(euint16 a, euint16 b, uint8 tie) internal returns (euint8) {
        euint8 seatA = FHE.asEuint8(1);
        euint8 seatB = FHE.asEuint8(2);
        if (tie == 1) return FHE.select(FHE.gt(b, a), seatB, seatA);
        euint8 fallbackResult = tie == 2 ? seatB : FHE.select(FHE.gt(b, a), seatB, FHE.asEuint8(0));
        return FHE.select(FHE.gt(a, b), seatA, fallbackResult);
    }

    /// @notice After Settled only (S11): grant each human seat its own score rows. Bot mode: the bot's five cards
    ///         become public; the bot's score rows depend on the human's cards, so only the human gets them.
    function discloseBreakdown(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Settled) revert BadPhase();
        if (m.breakdownDisclosed) revert AlreadyDone();
        m.breakdownDisclosed = true;
        SeatState[2] storage ss = _s[id];
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            if (_isHuman(m, s)) {
                _allowRows(st, m.seat[s]);
            } else {
                _discloseCards(st);
                _allowRows(st, m.seat[0]);
            }
        }
        emit BreakdownDisclosed(id);
    }

    /// @notice PvP opt-in disclosure after settlement: the caller's own cards and the counters that depend
    ///         only on them and the public kill facts. Nothing that depends on the opponent's cards.
    function disclose(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Settled) revert BadPhase();
        uint8 seat = _seatOf(m, msg.sender);
        SeatState storage st = _s[id][seat];
        if (st.disclosed || !m.breakdownDisclosed) revert NotReady();
        st.disclosed = true;
        _discloseCards(st);
        FHE.makePubliclyDecryptable(st.hitsOn);
        FHE.makePubliclyDecryptable(st.missionKills);
        emit SeatDisclosed(id, seat);
    }

    function _discloseCards(SeatState storage st) internal {
        FHE.makePubliclyDecryptable(st.firstVulnCard);
        FHE.makePubliclyDecryptable(st.firstMissionCard);
        FHE.makePubliclyDecryptable(st.vulnCard);
        FHE.makePubliclyDecryptable(st.missionCard);
        FHE.makePubliclyDecryptable(st.intrigueCard);
    }


    function _allowRows(SeatState storage st, address o) internal {
        FHE.allow(st.vulnPts, o);
        FHE.allow(st.missionPts, o);
        FHE.allow(st.bonus, o);
        FHE.allow(st.total, o);
        FHE.allow(st.paidHitsOn, o);
    }

    // ================================================================ KMS-verified results

    /// @notice Verify and store the clear public seed (Upgrade and Curse deals, initial bot style).
    function publishPublicDeals(uint256 id, uint32 seed, bytes calldata proof) external {
        Match storage m = _match(id);
        if (m.phase == Phase.WaitingForB || m.phase == Phase.Aborted) revert BadPhase();
        if (m.dealsPublished) revert AlreadyDone();
        bytes32[] memory hs = new bytes32[](1);
        hs[0] = euint32.unwrap(m.publicSeed);
        FHE.checkSignatures(hs, abi.encode(seed), proof);
        m.dealsPublished = true;
        m.publicSeedClear = seed;
        emit PublicDealsPublished(id, seed);
    }

    /// @notice Verify the KMS-signed outcome of the stored outcome handle and close the match.
    function settle(uint256 id, uint8 outcome, bytes calldata proof) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Finalized) revert BadPhase();
        if (!m.dealsPublished) revert NotReady();
        if (outcome > 2) revert BadValue();
        bytes32[] memory hs = new bytes32[](1);
        hs[0] = euint8.unwrap(m.outcomeHandle);
        FHE.checkSignatures(hs, abi.encode(outcome), proof);
        m.phase = Phase.Settled;
        m.outcome = outcome;
        address winner = outcome == 0 ? address(0) : m.seat[outcome - 1];
        emit MatchSettled(id, outcome, winner);
        // The match is settled above. A reverting callback only means the league did not credit it.
        address hook = league;
        if (m.mode == Mode.Bot && hook.code.length != 0) {
            euint16 total = _s[id][0].total;
            FHE.allowTransient(total, hook);
            if (gasleft() < LEAGUE_GAS + LEAGUE_GAS_RESERVE) revert NotReady();
            try ILeagueHook(hook).credit{gas: LEAGUE_GAS}(m.seat[0], id, total) {} catch {
                emit LeagueCreditFailed(id);
            }
        }
    }

    /// @notice Close a match without an outcome. PvP: anyone, after the join or report window. Bot: seat A, while Active.
    function abort(uint256 id) external {
        Match storage m = _match(id);
        if (m.mode == Mode.Bot) {
            // S8: the human may close an unfinished practice match (no stakes, no outcome).
            if (msg.sender != m.seat[0]) revert NotSeat();
            if (m.phase != Phase.Active) revert BadPhase();
        } else if (m.phase == Phase.WaitingForB) {
            if (block.timestamp <= m.openedAt + JOIN_WINDOW) revert DeadlineNotPassed();
        } else if (m.phase == Phase.Active) {
            if (m.reportsDone == ROUNDS) revert BadPhase(); // all fights reported: anyone can finalize
            if (block.timestamp <= m.openedAt + REPORT_WINDOW) revert DeadlineNotPassed();
        } else {
            revert BadPhase();
        }
        m.phase = Phase.Aborted;
        emit MatchAborted(id);
    }

    // ================================================================ views

    struct MatchView {
        Mode mode;
        Phase phase;
        address seatA;
        address seatB;
        uint8 reportsDone;
        uint8 drafted;
        uint8 winsA;
        uint8 winsB;
        uint8 lastKiller;
        uint8 round6Winner;
        bool dealsPublished;
        uint32 publicSeedClear;
        bool scorePrepared;
        bool breakdownDisclosed;
        uint8 outcome;
        uint64 openedAt;
        bytes32 publicSeed;
        bytes32 secretSeed;
        bytes32 privateDraws;
        bytes32 outcomeHandle;
    }

    function getMatch(uint256 id) external view returns (MatchView memory v) {
        Match storage m = _m[id];
        v.mode = m.mode;
        v.phase = m.phase;
        v.seatA = m.seat[0];
        v.seatB = m.seat[1];
        v.reportsDone = m.reportsDone;
        v.drafted = m.drafted;
        v.winsA = m.wins[0];
        v.winsB = m.wins[1];
        v.lastKiller = m.lastKiller;
        v.round6Winner = m.round6Winner;
        v.dealsPublished = m.dealsPublished;
        v.publicSeedClear = m.publicSeedClear;
        v.scorePrepared = m.scorePrepared;
        v.breakdownDisclosed = m.breakdownDisclosed;
        v.outcome = m.outcome;
        v.openedAt = m.openedAt;
        v.publicSeed = euint32.unwrap(m.publicSeed);
        v.secretSeed = euint32.unwrap(m.secretSeed);
        v.privateDraws = euint32.unwrap(m.privateDraws);
        v.outcomeHandle = euint8.unwrap(m.outcomeHandle);
    }

    struct SeatView {
        bytes32[5] pad;
        bytes32 firstVulnCard;
        bytes32 firstMissionCard;
        bytes32 vulnCard;
        bytes32 missionCard;
        bytes32 intrigueCard;
        bytes32 vulnProps;
        bytes32 missionProps;
        bytes32 intrigueProps;
        bytes32 hitsOn;
        bytes32 missionKills;
        bytes32 paidHitsOn;
        bytes32 vulnPts;
        bytes32 missionPts;
        bytes32 bonus;
        bytes32 total;
    }

    /// @notice Handles of one seat. Handles are public identifiers; the ACL protects the values.
    function getSeat(uint256 id, uint8 seat) external view returns (SeatView memory v) {
        SeatState storage st = _s[id][seat];
        for (uint256 d = 0; d < 5; d++) v.pad[d] = euint8.unwrap(st.pad[d]);
        v.firstVulnCard = euint8.unwrap(st.firstVulnCard);
        v.firstMissionCard = euint8.unwrap(st.firstMissionCard);
        v.vulnCard = euint8.unwrap(st.vulnCard);
        v.missionCard = euint8.unwrap(st.missionCard);
        v.intrigueCard = euint8.unwrap(st.intrigueCard);
        v.vulnProps = euint32.unwrap(st.vulnProps);
        v.missionProps = euint32.unwrap(st.missionProps);
        v.intrigueProps = euint32.unwrap(st.intrigueProps);
        v.hitsOn = euint8.unwrap(st.hitsOn);
        v.missionKills = euint8.unwrap(st.missionKills);
        v.paidHitsOn = euint8.unwrap(st.paidHitsOn);
        v.vulnPts = euint16.unwrap(st.vulnPts);
        v.missionPts = euint16.unwrap(st.missionPts);
        v.bonus = euint16.unwrap(st.bonus);
        v.total = euint16.unwrap(st.total);
    }

    function hintOf(uint256 id, uint8 round, uint8 seat) external view returns (bytes32) {
        return euint8.unwrap(_hint[id][round][seat]);
    }

    /// @notice Canonical public Upgrade pool of round 3 or 5 (4 distinct cards of 16). Needs published deals.
    function upgradePool(uint256 id, uint8 round) external view returns (uint8[4] memory pool) {
        Match storage m = _m[id];
        if (!m.dealsPublished) revert NotReady();
        if (round != 3 && round != 5) revert BadRound();
        uint8[16] memory order = shuffle(m.publicSeedClear, 1, CardTable.UPGRADE_CATALOG);
        uint8 off = round == 3 ? 0 : 4;
        for (uint8 i = 0; i < 4; i++) pool[i] = order[off + i];
    }

    /// @notice Canonical public Curse pool (3 distinct cards of 8). Needs published deals.
    function cursePool(uint256 id) external view returns (uint8[3] memory pool) {
        Match storage m = _m[id];
        if (!m.dealsPublished) revert NotReady();
        uint8[16] memory order = shuffle(m.publicSeedClear, 2, CardTable.CURSE_CATALOG);
        for (uint8 i = 0; i < 3; i++) pool[i] = order[i];
    }

    /// @notice Public deal shuffle: catalog ids sorted by keccak256(seed, domain, id). Same code in client/deals.ts.
    function shuffle(uint32 seed, uint8 domain, uint8 n) public pure returns (uint8[16] memory order) {
        bytes32[16] memory key;
        for (uint8 i = 0; i < n; i++) {
            order[i] = i;
            key[i] = keccak256(abi.encodePacked(seed, domain, i));
        }
        for (uint8 i = 0; i < n; i++) {
            uint8 best = i;
            for (uint8 j = i + 1; j < n; j++) if (key[j] < key[best]) best = j;
            (key[i], key[best]) = (key[best], key[i]);
            (order[i], order[best]) = (order[best], order[i]);
        }
    }

    // ================================================================ helpers

    function _match(uint256 id) internal view returns (Match storage m) {
        m = _m[id];
        if (m.mode == Mode.None) revert UnknownMatch();
    }

    function _seatOf(Match storage m, address a) internal view returns (uint8) {
        if (a == m.seat[0]) return 0;
        if (m.mode == Mode.PvP && a == m.seat[1]) return 1;
        revert NotSeat();
    }

    function _isHuman(Match storage m, uint8 s) internal view returns (bool) {
        return s == 0 || m.mode == Mode.PvP;
    }

    function _isSecretRound(uint8 r) internal pure returns (bool) {
        return r != 0 && r <= ROUNDS && r != 3;
    }

    function _isVulnerability(uint8 r) internal pure returns (bool) {
        return r == 1 || r == 4;
    }

    function _draftIndex(uint8 r) internal pure returns (uint8) {
        return r < 3 ? r - 1 : r - 2;
    }

    /// @dev (x >> off) & mask as euint8.
    function _bits(euint32 x, uint8 off, uint8 mask) internal returns (euint8) {
        return FHE.and(FHE.asEuint8(FHE.shr(x, off)), mask);
    }

    /// @dev Each secret category uses three bits for r, two for s (step = 2s + 1), and three for x.
    function _dealKey(euint32 seed, uint8 c) internal returns (euint8 r, euint8 step, euint8 x) {
        // Each category owns one byte. Move bits 3..4 directly to positions 1..2, then set bit 0.
        euint8 key = FHE.asEuint8(c == 0 ? seed : FHE.shr(seed, 8 * c));
        r = FHE.and(key, uint8(7));
        step = FHE.or(FHE.and(FHE.shr(key, uint8(2)), uint8(6)), uint8(1));
        x = FHE.shr(key, uint8(5));
    }

    /// @dev card(i) = ((r + step*i) mod 8) XOR x. Distinct for distinct i in [0, 8) because step is odd.
    function _cardAt(euint8 r, euint8 step, euint8 x, euint8 i) internal returns (euint8) {
        return FHE.xor(FHE.and(FHE.add(r, FHE.mul(step, i)), uint8(7)), x);
    }

    /// @dev Encrypt the eight public constants once per draft. Each seat still selects with its own card.
    function _dealTable(uint8 category) internal returns (euint32[8] memory table) {
        if (category == 2) return table;
        uint32[8] memory values = category == 0 ? CardTable.vulnerability() : CardTable.mission();
        for (uint8 i = 0; i < 8; ++i) table[i] = FHE.asEuint32(values[i]);
    }

    /// @dev 8-entry table lookup as a 3-level select tree on the bits of idx (idx in [0, 8)).
    function _lookup8(euint8 idx, euint32[8] memory t) internal returns (euint32) {
        ebool b0 = FHE.ne(FHE.and(idx, uint8(1)), uint8(0));
        ebool b1 = FHE.ne(FHE.and(idx, uint8(2)), uint8(0));
        ebool b2 = FHE.ne(FHE.and(idx, uint8(4)), uint8(0));
        euint32 l0 = FHE.select(b0, t[1], t[0]);
        euint32 l1 = FHE.select(b0, t[3], t[2]);
        euint32 l2 = FHE.select(b0, t[5], t[4]);
        euint32 l3 = FHE.select(b0, t[7], t[6]);
        return FHE.select(b2, FHE.select(b1, l3, l2), FHE.select(b1, l1, l0));
    }

    function _keep8(euint8 v) internal returns (euint8) {
        FHE.allowThis(v);
        return v;
    }

    function _keepB(ebool v) internal returns (ebool) {
        FHE.allowThis(v);
        return v;
    }

    function _keep16(euint16 v) internal returns (euint16) {
        FHE.allowThis(v);
        return v;
    }
}
