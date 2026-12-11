// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {CardTable} from "./CardTable.sol";

/// @title BlindFight
/// @notice Confidential Secret Build of a 1v1 shooter match: every card deal is drawn with FHE.rand at match
///         start; Vulnerability, Mission and Intrigue stay encrypted and are scored against public kill facts;
///         only the match outcome is made public and verified with the KMS signatures.
/// @dev    Design and ACL matrix: docs/DESIGN.md. No owner, no proxy, no admin path to any ciphertext.
///         No ciphertext value drives a branch, a revert, a loop bound or an event field.
contract BlindFight is ZamaEthereumConfig, EIP712 {
    // ---------------------------------------------------------------- constants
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
    uint8 internal constant K_SAFETY_NET = 9;
    uint16 internal constant KILLER_BIT = 0x8000; // kill word (docs/WIRE.md): facts | selfOut << 14 | killerSeat << 15
    uint16 internal constant SELF_OUT_BIT = 0x4000;

    // privateDraws bit layout (contract only)
    uint8 internal constant PD_VULN_COIN = 0; // + seat
    uint8 internal constant PD_MISSION_REP = 2; // + 2*seat, 2 bits
    uint8 internal constant PD_BOT_MISSION = 8; // 2 bits
    uint8 internal constant PD_BOT_INTRIGUE = 10; // 2 bits
    uint8 internal constant PD_CURSE_COIN = 12; // + seat
    uint8 internal constant PD_JACKPOT_COIN = 16; // + seat
    uint8 internal constant PD_STYLE_FLIP = 18; // 2 bits; both set = flip the public bot style
    uint8 internal constant PD_BOT_BAN = 20; // 12 bits; bot Vulnerability ban = value % 3 (S9)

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
        euint8[3] pad; // 0 Vulnerability, 1 Mission, 2 Intrigue
        euint8 vulnCard;
        euint32 vulnProps; // kill-fact mask
        euint8 missionCard;
        euint32 missionProps; // kill-fact mask | botStyle << 16
        euint8 intrigueCard;
        euint32 intrigueProps; // rule kind (0 = none or burned)
        euint8 curseSlot; // public result (slot in the public Curse pool)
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
        euint16 safetyNetAmt;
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
        bool curseLocked;
        uint8 curseBan;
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
        euint8 burnedMission;
        euint8 burnedIntrigue;
        euint8 botStyle;
        euint8 outcomeHandle;
    }

    uint256 public matchCount;
    mapping(uint256 => Match) internal _m;
    mapping(uint256 => SeatState[2]) internal _s;
    mapping(uint256 => mapping(uint8 => euint8[2])) internal _hint; // match => round => seat
    mapping(bytes32 => bool) public usedPad;

    // ---------------------------------------------------------------- events
    event MatchCreated(uint256 indexed id, Mode mode, address indexed seatA, address indexed seatB);
    event MatchJoined(uint256 indexed id, address indexed seatB);
    event PickLocked(uint256 indexed id, uint8 round, uint8 seat);
    event DraftResolved(uint256 indexed id, uint8 round, bytes32 burnedHandle);
    event CurseResolved(uint256 indexed id, uint8 seat, uint8 ban, bytes32 slotHandle);
    event ReportAccepted(uint256 indexed id, uint8 round, uint8 winner, bytes32 killsHash);
    event ScorePrepared(uint256 indexed id);
    event MatchFinalized(uint256 indexed id, bytes32 outcomeHandle);
    event BreakdownDisclosed(uint256 indexed id);
    event PublicDealsPublished(uint256 indexed id, uint32 seed);
    event MatchSettled(uint256 indexed id, uint8 outcome, address winner);
    event MatchAborted(uint256 indexed id);
    event SeatDisclosed(uint256 indexed id, uint8 seat);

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

    constructor() EIP712("BlindFight", "1") {}

    // ================================================================ setup

    /// @notice Bot match. Seat A = caller (burner key), seat B = bot (address(0), never granted anything).
    function createBotMatch(externalEuint8[3] calldata pads, bytes calldata proof) external returns (uint256 id) {
        id = ++matchCount;
        Match storage m = _m[id];
        m.mode = Mode.Bot;
        m.seat[0] = msg.sender;
        _importPads(_s[id][0], pads, proof);
        _deal(m, id);
        emit MatchCreated(id, Mode.Bot, msg.sender, address(0));
    }

    /// @notice PvP match. Seat B must call joinPvP; the deal is drawn only when both seats are bound.
    function createPvP(address seatB, externalEuint8[3] calldata pads, bytes calldata proof) external returns (uint256 id) {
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

    function joinPvP(uint256 id, externalEuint8[3] calldata pads, bytes calldata proof) external {
        Match storage m = _match(id);
        if (m.phase != Phase.WaitingForB) revert BadPhase();
        if (msg.sender != m.seat[1]) revert NotSeat();
        if (block.timestamp > m.openedAt + JOIN_WINDOW) revert DeadlinePassed();
        _importPads(_s[id][1], pads, proof);
        _deal(m, id);
        emit MatchJoined(id, msg.sender);
    }

    function _importPads(SeatState storage st, externalEuint8[3] calldata pads, bytes calldata proof) internal {
        // S10: an empty proof would accept the zero sentinel or any euint8 already allowed to the sender.
        if (proof.length == 0) revert BadValue();
        for (uint256 d = 0; d < 3; d++) {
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

    /// @notice Bot mode: the human's pick for a secret draft (round 1, 2 or 6). `masked = (slot - pad) mod 256`.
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

    /// @notice PvP: lock this seat's masked pick. The second lock resolves the draft.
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
            else if (forced) slot[s] = round == 1 ? _mod3(FHE.randEuint16()) : FHE.randEuint8(4);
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
        if (round == 1) return _mod3(FHE.asEuint16(FHE.shr(m.privateDraws, PD_BOT_BAN))); // 12 bits left
        return _bits(m.privateDraws, round == 2 ? PD_BOT_MISSION : PD_BOT_INTRIGUE, 3);
    }

    /// @dev A 3-way ban from a uniform 12- or 16-bit value: x % 3 (bias at most 1/4096; S9).
    function _mod3(euint16 x) internal returns (euint8) {
        return FHE.asEuint8(FHE.rem(x, uint16(3)));
    }

    function _resolve(Match storage m, uint256 id, uint8 round, euint8 slotA, euint8 slotB) internal {
        SeatState[2] storage ss = _s[id];
        bytes32 burned;
        if (round == 1) {
            _resolveVulnerability(m, ss, slotA, slotB);
        } else if (round == 2) {
            burned = _resolveMission(m, ss, slotA, slotB);
        } else {
            burned = _resolveIntrigue(m, ss, slotA, slotB);
        }
        m.drafted |= uint8(1) << round;
        m.openedAt = uint64(block.timestamp);
        emit DraftResolved(id, round, burned);
    }

    /// @dev Ban 1 of 3, receive one of the other 2 by a fair coin: k = ban + 1 + coin; slot = k >= 3 ? k - 3 : k.
    function _resolveVulnerability(Match storage m, SeatState[2] storage ss, euint8 slotA, euint8 slotB) internal {
        (euint8 r, euint8 step, euint8 x) = _dealKey(m.secretSeed, 0);
        euint8[2] memory slot = [slotA, slotB];
        for (uint8 s = 0; s < 2; s++) {
            euint8 ban = FHE.select(FHE.eq(slot[s], uint8(3)), FHE.asEuint8(0), slot[s]);
            euint8 k = FHE.add(FHE.add(ban, uint8(1)), _bits(m.privateDraws, PD_VULN_COIN + s, 1));
            euint8 vslot = FHE.select(FHE.ge(k, uint8(3)), FHE.sub(k, uint8(3)), k);
            euint8 card = _cardAt(r, step, x, vslot);
            euint32 props = _lookup8(card, CardTable.vulnerability());
            _storeCard(m, s, card);
            ss[s].vulnCard = card;
            FHE.allowThis(props);
            ss[s].vulnProps = props;
        }
    }

    /// @dev Same pick burns (public); each seat then gets reserve position 4 + rep (rep fair 2-bit draw).
    function _resolveMission(
        Match storage m,
        SeatState[2] storage ss,
        euint8 slotA,
        euint8 slotB
    ) internal returns (bytes32) {
        (euint8 r, euint8 step, euint8 x) = _dealKey(m.secretSeed, 1);
        ebool same = FHE.eq(slotA, slotB);
        euint8[2] memory slot = [slotA, slotB];
        for (uint8 s = 0; s < 2; s++) {
            euint8 rep = FHE.add(_bits(m.privateDraws, PD_MISSION_REP + 2 * s, 3), uint8(4));
            euint8 card = _cardAt(r, step, x, FHE.select(same, rep, slot[s]));
            euint32 props = _lookup8(card, CardTable.mission());
            _storeCard(m, s, card);
            ss[s].missionCard = card;
            FHE.allowThis(props);
            ss[s].missionProps = props;
        }
        // Operand order differs from the card select above on purpose: distinct handles, no ACL aliasing (r2 P3-2).
        euint8 burned = FHE.select(same, _cardAt(r, step, x, slotA), FHE.asEuint8(NONE));
        FHE.allowThis(burned);
        FHE.makePubliclyDecryptable(burned);
        m.burnedMission = burned;
        if (m.mode == Mode.Bot) _publishBotStyle(m, ss[1].missionProps);
        return euint8.unwrap(burned);
    }

    /// @dev Public style hint of the bot: its Mission style, flipped with probability 1/4 by two contract-only
    ///      bits, so a style never proves the Mission (S4; test/BotStyle.ts enumerates every deal).
    function _publishBotStyle(Match storage m, euint32 missionProps) internal {
        euint8 style = FHE.xor(
            FHE.and(FHE.asEuint8(FHE.shr(missionProps, uint8(16))), uint8(1)),
            FHE.asEuint8(FHE.eq(_bits(m.privateDraws, PD_STYLE_FLIP, 3), uint8(3)))
        );
        FHE.allowThis(style);
        FHE.makePubliclyDecryptable(style);
        m.botStyle = style;
    }

    /// @dev Same pick burns (public); nobody gets a card (NONE, properties zero).
    function _resolveIntrigue(
        Match storage m,
        SeatState[2] storage ss,
        euint8 slotA,
        euint8 slotB
    ) internal returns (bytes32) {
        (euint8 r, euint8 step, euint8 x) = _dealKey(m.secretSeed, 2);
        ebool same = FHE.eq(slotA, slotB);
        euint8[2] memory slot = [slotA, slotB];
        euint8 rawA;
        for (uint8 s = 0; s < 2; s++) {
            euint8 raw = _cardAt(r, step, x, slot[s]);
            if (s == 0) rawA = raw;
            euint8 card = FHE.select(same, FHE.asEuint8(NONE), raw);
            euint32 props = FHE.select(same, FHE.asEuint32(0), _lookup8(raw, CardTable.intrigue())); // rule kind
            _storeCard(m, s, card);
            ss[s].intrigueCard = card;
            FHE.allowThis(props);
            ss[s].intrigueProps = props;
        }
        // Swapped operands versus the seat card select: distinct handles, no ACL aliasing (r2 P3-2).
        euint8 burned = FHE.select(same, rawA, FHE.asEuint8(NONE));
        FHE.allowThis(burned);
        FHE.makePubliclyDecryptable(burned);
        m.burnedIntrigue = burned;
        return euint8.unwrap(burned);
    }

    function _storeCard(Match storage m, uint8 s, euint8 card) internal {
        FHE.allowThis(card);
        if (_isHuman(m, s)) FHE.allow(card, m.seat[s]);
    }

    // ================================================================ public Curse roll

    /// @notice Public Curse ban -> hidden fair coin -> public result slot (slot in the public Curse pool).
    ///         The coins live in the contract-only privateDraws, so nobody can preview the result of a ban.
    ///         Bot mode: the bot ban is a contract-only draw; the human never chooses it.
    function lockCurseBan(uint256 id, uint8 ban) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Active) revert BadPhase();
        // Owner decision D-A1-1: the ban is made on the round-4 screen (after report 3, before report 4).
        if (m.reportsDone != 3) revert BadRound();
        if (ban > 2) revert BadValue();
        uint8 seat = _seatOf(m, msg.sender);
        _curse(m, id, seat, ban, FHE.asEuint8(ban));
        if (m.mode == Mode.Bot) _curse(m, id, 1, NONE, _mod3(FHE.randEuint16()));
    }

    function _curse(Match storage m, uint256 id, uint8 seat, uint8 banPublic, euint8 ban) internal {
        SeatState storage st = _s[id][seat];
        if (st.curseLocked) revert AlreadyDone();
        st.curseLocked = true;
        st.curseBan = banPublic;
        euint8 k = FHE.add(FHE.add(ban, uint8(1)), _bits(m.privateDraws, PD_CURSE_COIN + seat, 1));
        euint8 slot = FHE.select(FHE.ge(k, uint8(3)), FHE.sub(k, uint8(3)), k);
        FHE.allowThis(slot);
        FHE.makePubliclyDecryptable(slot);
        st.curseSlot = slot;
        emit CurseResolved(id, seat, banPublic, euint8.unwrap(slot));
    }

    /// @dev A seat that skipped the Curse ban gets a sealed random ban at the report of fight 4, so nobody
    ///      avoids the Curse by not calling lockCurseBan. The ban value stays hidden (curseBan = NONE).
    function _autoCurse(Match storage m, uint256 id) internal {
        for (uint8 s = 0; s < 2; s++) {
            if (_s[id][s].curseLocked) continue;
            _curse(m, id, s, NONE, _mod3(FHE.randEuint16()));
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
        if (round == 4) _autoCurse(m, id);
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
        ebool hitV = FHE.ne(FHE.and(ss[victim].vulnProps, uint32(facts)), uint32(0));
        ss[victim].hitsOn = FHE.add(ss[victim].hitsOn, FHE.asEuint8(hitV));
        acc.touchedV[victim] = true;
        if (_isHuman(m, killer)) {
            euint8 bit = FHE.shl(FHE.asEuint8(hitV), k);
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
            st.finalBlowAmt = _keep16(FHE.select(FHE.eq(kind, K_FINAL_BLOW), FHE.asEuint16(CardTable.FINAL_BLOW), zero));
            st.cleanSheetAmt = _keep16(FHE.select(FHE.eq(kind, K_CLEAN_SHEET), FHE.asEuint16(CardTable.CLEAN_SHEET), zero));
            st.safetyNetAmt = _keep16(FHE.select(FHE.eq(kind, K_SAFETY_NET), FHE.asEuint16(CardTable.SAFETY_NET), zero));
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
            bonus = FHE.add(bonus, FHE.select(FHE.le(st.hitsOn, uint8(CardTable.CLEAN_SHEET_MAX_HITS)), st.cleanSheetAmt, zero));
            bonus = FHE.add(bonus, FHE.select(FHE.eq(st.missionKills, uint8(0)), st.safetyNetAmt, zero));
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
        uint8 tie = m.wins[0] > m.wins[1] ? 1 : (m.wins[1] > m.wins[0] ? 2 : (m.round6Winner < 2 ? m.round6Winner + 1 : 0));
        euint8 outcome = FHE.select(
            FHE.gt(ss[0].total, ss[1].total),
            FHE.asEuint8(1),
            FHE.select(FHE.gt(ss[1].total, ss[0].total), FHE.asEuint8(2), FHE.asEuint8(tie))
        );
        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);
        m.outcomeHandle = outcome;
        m.phase = Phase.Finalized;
        emit MatchFinalized(id, euint8.unwrap(outcome));
    }

    /// @notice After Settled only (S11): grant each human seat its own score rows. Bot mode: the bot's three cards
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
                FHE.makePubliclyDecryptable(st.vulnCard);
                FHE.makePubliclyDecryptable(st.missionCard);
                FHE.makePubliclyDecryptable(st.intrigueCard);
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
        FHE.makePubliclyDecryptable(st.vulnCard);
        FHE.makePubliclyDecryptable(st.missionCard);
        FHE.makePubliclyDecryptable(st.intrigueCard);
        FHE.makePubliclyDecryptable(st.hitsOn);
        FHE.makePubliclyDecryptable(st.missionKills);
        emit SeatDisclosed(id, seat);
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
        bytes32 burnedMission;
        bytes32 burnedIntrigue;
        bytes32 botStyle;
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
        v.burnedMission = euint8.unwrap(m.burnedMission);
        v.burnedIntrigue = euint8.unwrap(m.burnedIntrigue);
        v.botStyle = euint8.unwrap(m.botStyle);
        v.outcomeHandle = euint8.unwrap(m.outcomeHandle);
    }

    struct SeatView {
        bytes32[3] pad;
        bytes32 vulnCard;
        bytes32 missionCard;
        bytes32 intrigueCard;
        bytes32 vulnProps;
        bytes32 missionProps;
        bytes32 intrigueProps;
        bytes32 curseSlot;
        bool curseLocked;
        uint8 curseBan;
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
        for (uint256 d = 0; d < 3; d++) v.pad[d] = euint8.unwrap(st.pad[d]);
        v.vulnCard = euint8.unwrap(st.vulnCard);
        v.missionCard = euint8.unwrap(st.missionCard);
        v.intrigueCard = euint8.unwrap(st.intrigueCard);
        v.vulnProps = euint32.unwrap(st.vulnProps);
        v.missionProps = euint32.unwrap(st.missionProps);
        v.intrigueProps = euint32.unwrap(st.intrigueProps);
        v.curseSlot = euint8.unwrap(st.curseSlot);
        v.curseLocked = st.curseLocked;
        v.curseBan = st.curseBan;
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
        return r == 1 || r == 2 || r == ROUNDS;
    }

    function _draftIndex(uint8 r) internal pure returns (uint8) {
        return r == 1 ? 0 : (r == 2 ? 1 : 2);
    }

    /// @dev (x >> off) & mask as euint8.
    function _bits(euint32 x, uint8 off, uint8 mask) internal returns (euint8) {
        return FHE.and(FHE.asEuint8(FHE.shr(x, off)), mask);
    }

    /// @dev Deal key of a secret category c (0 Vulnerability, 1 Mission, 2 Intrigue): r (3 bits), step = 2s+1, x (3 bits).
    function _dealKey(euint32 seed, uint8 c) internal returns (euint8 r, euint8 step, euint8 x) {
        uint8 base = 8 * c;
        r = _bits(seed, base, 7);
        step = FHE.or(FHE.shl(_bits(seed, base + 3, 3), uint8(1)), uint8(1));
        x = _bits(seed, base + 5, 7);
    }

    /// @dev card(i) = ((r + step*i) mod 8) XOR x. Distinct for distinct i in [0, 8) because step is odd.
    function _cardAt(euint8 r, euint8 step, euint8 x, euint8 i) internal returns (euint8) {
        return FHE.xor(FHE.and(FHE.add(r, FHE.mul(step, i)), uint8(7)), x);
    }

    /// @dev 8-entry table lookup as a 3-level select tree on the bits of idx (idx in [0, 8)).
    function _lookup8(euint8 idx, uint32[8] memory t) internal returns (euint32) {
        ebool b0 = FHE.ne(FHE.and(idx, uint8(1)), uint8(0));
        ebool b1 = FHE.ne(FHE.and(idx, uint8(2)), uint8(0));
        ebool b2 = FHE.ne(FHE.and(idx, uint8(4)), uint8(0));
        euint32 l0 = FHE.select(b0, FHE.asEuint32(t[1]), FHE.asEuint32(t[0]));
        euint32 l1 = FHE.select(b0, FHE.asEuint32(t[3]), FHE.asEuint32(t[2]));
        euint32 l2 = FHE.select(b0, FHE.asEuint32(t[5]), FHE.asEuint32(t[4]));
        euint32 l3 = FHE.select(b0, FHE.asEuint32(t[7]), FHE.asEuint32(t[6]));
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
