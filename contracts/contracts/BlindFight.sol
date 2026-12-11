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
    uint8 public constant MAX_KILLS = 8;
    uint8 public constant NONE = 255;
    uint64 public constant LOCK_WINDOW = 120;
    uint64 public constant REPORT_WINDOW = 600;
    uint64 public constant JOIN_WINDOW = 600;

    // Intrigue kinds (docs/DESIGN.md section 4)
    uint8 internal constant K_COMEBACK = 1;
    uint8 internal constant K_INSURANCE = 2;
    uint8 internal constant K_ALL_IN = 3;
    uint8 internal constant K_SABOTAGE = 4;
    uint8 internal constant K_FINAL_BLOW = 5;

    // privateDraws bit layout (contract only)
    uint8 internal constant PD_VULN_COIN = 0; // + seat
    uint8 internal constant PD_MISSION_REP = 2; // + 2*seat, 2 bits
    uint8 internal constant PD_BOT_BAN = 6; // 2 bits
    uint8 internal constant PD_BOT_MISSION = 8; // 2 bits
    uint8 internal constant PD_BOT_INTRIGUE = 10; // 2 bits
    uint8 internal constant PD_CURSE_COIN = 12; // + seat
    uint8 internal constant PD_BOT_CURSE_BAN = 14; // 2 bits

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
        euint32 vulnProps;
        euint8 missionCard;
        euint32 missionProps;
        euint8 intrigueCard;
        euint32 intrigueProps;
        euint8 curseSlot; // public result (slot in the public Curse pool)
        euint8 vulnHits;
        euint8 missionProgress;
        euint8 hunterCount;
        // prepared score inputs
        euint16 vPts;
        euint8 shield;
        euint8 target;
        euint16 rewardIfMet;
        euint16 penaltyIfMissed;
        euint16 comeback;
        euint16 finalBlow;
        euint16 hunterParam;
        // final breakdown
        euint16 pos;
        euint16 penalty;
        euint16 gainV;
        euint16 reward;
        euint16 bonus;
        euint8 effHits;
        ebool met;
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
        for (uint256 d = 0; d < 3; d++) {
            bytes32 h = externalEuint8.unwrap(pads[d]);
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
        _resolvePvP(m, id, round, true);
    }

    function _resolvePvP(Match storage m, uint256 id, uint8 round, bool forced) internal {
        SeatState[2] storage ss = _s[id];
        uint8 d = _draftIndex(round);
        euint8[2] memory slot;
        for (uint8 s = 0; s < 2; s++) {
            if (ss[s].locked) slot[s] = _unmask(ss[s].pad[d], ss[s].masked);
            else if (forced) slot[s] = FHE.randEuint8(4);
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
        uint8 off = round == 1 ? PD_BOT_BAN : (round == 2 ? PD_BOT_MISSION : PD_BOT_INTRIGUE);
        return _bits(m.privateDraws, off, 3);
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
        euint8 burned = FHE.select(same, _cardAt(r, step, x, slotA), FHE.asEuint8(NONE));
        FHE.allowThis(burned);
        FHE.makePubliclyDecryptable(burned);
        m.burnedMission = burned;
        if (m.mode == Mode.Bot) {
            // Coarse public style of the bot (2 Missions per style; docs/DESIGN.md section 10).
            euint8 style = FHE.and(FHE.asEuint8(FHE.shr(ss[1].missionProps, uint8(28))), uint8(3));
            FHE.allowThis(style);
            FHE.makePubliclyDecryptable(style);
            m.botStyle = style;
        }
        return euint8.unwrap(burned);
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
            euint32 props = FHE.select(same, FHE.asEuint32(0), _lookup8(raw, CardTable.intrigue()));
            _storeCard(m, s, card);
            ss[s].intrigueCard = card;
            FHE.allowThis(props);
            ss[s].intrigueProps = props;
        }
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
        if (m.reportsDone > 3) revert BadRound();
        if (ban > 2) revert BadValue();
        uint8 seat = _seatOf(m, msg.sender);
        _curse(m, id, seat, ban, FHE.asEuint8(ban));
        if (m.mode == Mode.Bot) {
            euint8 raw = _bits(m.privateDraws, PD_BOT_CURSE_BAN, 3);
            _curse(m, id, 1, NONE, FHE.select(FHE.eq(raw, uint8(3)), FHE.asEuint8(0), raw));
        }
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
            euint8 raw = s == 1 && m.mode == Mode.Bot ? _bits(m.privateDraws, PD_BOT_CURSE_BAN, 3) : FHE.randEuint8(4);
            _curse(m, id, s, NONE, FHE.select(FHE.eq(raw, uint8(3)), FHE.asEuint8(0), raw));
        }
    }

    // ================================================================ fight reports

    /// @notice Report of one fight. Kill word: facts (bits 0-15) | killerSeat << 16 | victimSeat << 17.
    ///         Bot mode: only seat A, no signatures (browser-attested practice). PvP: anyone submits with
    ///         EIP-712 signatures of both seats.
    function report(
        uint256 id,
        uint8 round,
        uint8 winner,
        uint32[] calldata kills,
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
            bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(REPORT_TYPEHASH, id, round, winner, killsHash)));
            if (ECDSA.recover(digest, sigA) != m.seat[0] || ECDSA.recover(digest, sigB) != m.seat[1]) {
                revert BadSignature();
            }
        }
        if (round == 4) _autoCurse(m, id);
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

    function _score(Match storage m, uint256 id, uint8 round, uint32[] calldata kills) internal {
        SeatState[2] storage ss = _s[id];
        ScoreAcc memory acc;
        for (uint256 k = 0; k < kills.length; k++) {
            _scoreKill(m, ss, acc, round, uint8(k), kills[k]);
        }
        for (uint8 s = 0; s < 2; s++) {
            if (acc.touchedV[s]) FHE.allowThis(ss[s].vulnHits);
            if (acc.touchedK[s]) {
                FHE.allowThis(ss[s].missionProgress);
                if (round == ROUNDS) FHE.allowThis(ss[s].hunterCount);
            }
            if (acc.hasHint[s]) {
                FHE.allowThis(acc.hint[s]);
                FHE.allow(acc.hint[s], m.seat[s]);
                _hint[id][round][s] = acc.hint[s];
            }
        }
    }

    function _scoreKill(
        Match storage m,
        SeatState[2] storage ss,
        ScoreAcc memory acc,
        uint8 round,
        uint8 k,
        uint32 w
    ) internal {
        if (w >> 18 != 0) revert BadReport();
        uint32 facts = w & 0xFFFF;
        uint8 killer = uint8((w >> 16) & 1);
        uint8 victim = uint8((w >> 17) & 1);
        if (killer == victim) return; // self-kill / uncredited death: scores nothing
        ebool hitV = FHE.ne(FHE.and(ss[victim].vulnProps, facts), uint32(0));
        ss[victim].vulnHits = FHE.add(ss[victim].vulnHits, FHE.asEuint8(hitV));
        acc.touchedV[victim] = true;
        if (_isHuman(m, killer)) {
            euint8 bit = FHE.shl(FHE.asEuint8(hitV), k);
            acc.hint[killer] = acc.hasHint[killer] ? FHE.or(acc.hint[killer], bit) : bit;
            acc.hasHint[killer] = true;
        }
        if (round >= 2) {
            ebool hitM = FHE.ne(FHE.and(ss[killer].missionProps, facts), uint32(0));
            ss[killer].missionProgress = FHE.add(ss[killer].missionProgress, FHE.asEuint8(hitM));
            acc.touchedK[killer] = true;
        }
        if (round == ROUNDS) {
            ebool hitH = FHE.ne(FHE.and(ss[killer].intrigueProps, facts), uint32(0));
            ss[killer].hunterCount = FHE.add(ss[killer].hunterCount, FHE.asEuint8(hitH));
        }
        m.lastKiller = killer;
    }

    // ================================================================ scoring

    /// @notice Decode the static score inputs once the Intrigue draft is resolved (background tx during fight 6).
    function prepareScore(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Active) revert BadPhase();
        if (m.drafted & (uint8(1) << ROUNDS) == 0) revert NotReady();
        if (m.scorePrepared) revert AlreadyDone();
        m.scorePrepared = true;
        SeatState[2] storage ss = _s[id];
        euint16 zero16 = FHE.asEuint16(0);
        euint16[2] memory base;
        euint16[2] memory sabCut;
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            euint8 kind = FHE.and(FHE.asEuint8(FHE.shr(st.intrigueProps, uint8(24))), uint8(0x0F));
            euint16 param = FHE.and(FHE.asEuint16(FHE.shr(st.intrigueProps, uint8(16))), uint16(0xFF));
            euint16 mReward = FHE.and(FHE.asEuint16(FHE.shr(st.missionProps, uint8(16))), uint16(0xFF));
            ebool allIn = FHE.eq(kind, K_ALL_IN);

            st.vPts = _keep16(FHE.and(FHE.asEuint16(FHE.shr(st.vulnProps, uint8(16))), uint16(0xFF)));
            st.target = _keep8(FHE.and(FHE.asEuint8(FHE.shr(st.missionProps, uint8(24))), uint8(0x0F)));
            st.shield = _keep8(FHE.select(FHE.eq(kind, K_INSURANCE), FHE.asEuint8(param), FHE.asEuint8(0)));
            st.penaltyIfMissed = _keep16(FHE.select(allIn, param, zero16));
            st.comeback = _keep16(FHE.select(FHE.eq(kind, K_COMEBACK), param, zero16));
            st.finalBlow = _keep16(FHE.select(FHE.eq(kind, K_FINAL_BLOW), param, zero16));
            st.hunterParam = _keep16(param); // hunterCount is 0 unless the card is a HUNTER (mask 0 otherwise)
            base[s] = FHE.select(allIn, FHE.shl(mReward, uint8(1)), mReward);
            sabCut[s] = FHE.select(FHE.eq(kind, K_SABOTAGE), param, zero16);
        }
        for (uint8 s = 0; s < 2; s++) {
            euint16 cut = sabCut[1 - s];
            ss[s].rewardIfMet = _keep16(FHE.select(FHE.ge(base[s], cut), FHE.sub(base[s], cut), zero16));
        }
        emit ScorePrepared(id);
    }

    /// @notice Compute the encrypted score and the outcome handle (0 draw, 1 seat A, 2 seat B) after fight 6.
    function finalize(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Active) revert BadPhase();
        if (m.reportsDone != ROUNDS || !m.scorePrepared) revert NotReady();
        SeatState[2] storage ss = _s[id];
        euint16 zero16 = FHE.asEuint16(0);
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            euint8 eff = FHE.select(FHE.ge(st.vulnHits, st.shield), FHE.sub(st.vulnHits, st.shield), FHE.asEuint8(0));
            st.effHits = _keep8(eff);
            ss[1 - s].gainV = _keep16(FHE.mul(eff, st.vPts)); // the opponent earns from this seat's Vulnerability
            ebool met = FHE.ge(st.missionProgress, st.target);
            FHE.allowThis(met);
            st.met = met;
            st.reward = _keep16(FHE.select(met, st.rewardIfMet, zero16));
            st.penalty = _keep16(FHE.select(met, zero16, st.penaltyIfMissed));
            euint16 bonus = FHE.mul(st.hunterCount, st.hunterParam);
            if (m.wins[s] < m.wins[1 - s]) bonus = FHE.add(bonus, st.comeback); // public condition
            if (m.lastKiller == s) bonus = FHE.add(bonus, st.finalBlow); // public condition
            st.bonus = _keep16(bonus);
        }
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            euint16 pos = FHE.add(FHE.add(FHE.add(st.gainV, st.reward), st.bonus), uint16(CardTable.ROUND_WIN_POINTS) * m.wins[s]);
            st.pos = _keep16(pos);
        }
        // Compare without subtraction: A* = posA + penaltyB, B* = posB + penaltyA.
        euint16 aStar = FHE.add(ss[0].pos, ss[1].penalty);
        euint16 bStar = FHE.add(ss[1].pos, ss[0].penalty);
        uint8 tie = m.wins[0] > m.wins[1] ? 1 : (m.wins[1] > m.wins[0] ? 2 : 0);
        euint8 outcome = FHE.select(
            FHE.gt(aStar, bStar),
            FHE.asEuint8(1),
            FHE.select(FHE.gt(bStar, aStar), FHE.asEuint8(2), FHE.asEuint8(tie))
        );
        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);
        m.outcomeHandle = outcome;
        m.phase = Phase.Finalized;
        emit MatchFinalized(id, euint8.unwrap(outcome));
    }

    /// @notice Grant each human seat its own breakdown; in bot mode make the bot's secrets and breakdown public.
    function discloseBreakdown(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Finalized && m.phase != Phase.Settled) revert BadPhase();
        if (m.breakdownDisclosed) revert AlreadyDone();
        m.breakdownDisclosed = true;
        SeatState[2] storage ss = _s[id];
        for (uint8 s = 0; s < 2; s++) {
            SeatState storage st = ss[s];
            if (_isHuman(m, s)) {
                address o = m.seat[s];
                FHE.allow(st.pos, o);
                FHE.allow(st.penalty, o);
                FHE.allow(st.gainV, o);
                FHE.allow(st.reward, o);
                FHE.allow(st.bonus, o);
                FHE.allow(st.effHits, o);
                FHE.allow(st.met, o);
                FHE.allow(ss[1 - s].gainV, o); // what the opponent earned from my Vulnerability
            } else {
                _makeSeatPublic(st);
            }
        }
        emit BreakdownDisclosed(id);
    }

    /// @notice PvP opt-in full disclosure of the caller's own secrets after settlement.
    function disclose(uint256 id) external {
        Match storage m = _match(id);
        if (m.phase != Phase.Settled) revert BadPhase();
        uint8 seat = _seatOf(m, msg.sender);
        SeatState storage st = _s[id][seat];
        if (st.disclosed || !m.breakdownDisclosed) revert NotReady();
        st.disclosed = true;
        // Only values that depend on the caller's own secrets: not pos, reward or the caller's gainV
        // (those include the opponent's Vulnerability, Insurance or Sabotage).
        FHE.makePubliclyDecryptable(st.vulnCard);
        FHE.makePubliclyDecryptable(st.missionCard);
        FHE.makePubliclyDecryptable(st.intrigueCard);
        FHE.makePubliclyDecryptable(st.effHits);
        FHE.makePubliclyDecryptable(st.met);
        FHE.makePubliclyDecryptable(st.penalty);
        FHE.makePubliclyDecryptable(st.bonus);
        FHE.makePubliclyDecryptable(_s[id][1 - seat].gainV);
        emit SeatDisclosed(id, seat);
    }

    function _makeSeatPublic(SeatState storage st) internal {
        FHE.makePubliclyDecryptable(st.vulnCard);
        FHE.makePubliclyDecryptable(st.missionCard);
        FHE.makePubliclyDecryptable(st.intrigueCard);
        FHE.makePubliclyDecryptable(st.pos);
        FHE.makePubliclyDecryptable(st.penalty);
        FHE.makePubliclyDecryptable(st.gainV);
        FHE.makePubliclyDecryptable(st.reward);
        FHE.makePubliclyDecryptable(st.bonus);
        FHE.makePubliclyDecryptable(st.effHits);
        FHE.makePubliclyDecryptable(st.met);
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

    /// @notice PvP: close a stalled match (no join, or no report within the window). No outcome.
    function abort(uint256 id) external {
        Match storage m = _match(id);
        if (m.mode != Mode.PvP) revert BadMode();
        if (m.phase == Phase.WaitingForB) {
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
        bytes32 vulnHits;
        bytes32 missionProgress;
        bytes32 hunterCount;
        bytes32 pos;
        bytes32 penalty;
        bytes32 gainV;
        bytes32 reward;
        bytes32 bonus;
        bytes32 effHits;
        bytes32 met;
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
        v.vulnHits = euint8.unwrap(st.vulnHits);
        v.missionProgress = euint8.unwrap(st.missionProgress);
        v.hunterCount = euint8.unwrap(st.hunterCount);
        v.pos = euint16.unwrap(st.pos);
        v.penalty = euint16.unwrap(st.penalty);
        v.gainV = euint16.unwrap(st.gainV);
        v.reward = euint16.unwrap(st.reward);
        v.bonus = euint16.unwrap(st.bonus);
        v.effHits = euint8.unwrap(st.effHits);
        v.met = ebool.unwrap(st.met);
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

    function _keep16(euint16 v) internal returns (euint16) {
        FHE.allowThis(v);
        return v;
    }
}
