// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint8, euint16, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {BlindFightV6, ILeagueHook} from "./BlindFightV6.sol";

/// @title SecretLeague
/// @author BLIND FIGHT
/// @notice One 7-day season of three combat-neutral factions (0, 1, 2). Each day a player locks a secret faction.
///         Rated BlindFightV6 Bot matches add their encrypted match total to the faction the player picked for the
///         match's rated day. After a day closes, its faction totals and pick counts become public. After the season
///         closes, each player's faction points become public. The daily pick handles stay private.
/// @dev    Times are Unix seconds. Day d runs [seasonStart + d*DAY, dayEnd(d)). Its credit window ends at
///         dayEnd(d) + GRACE inclusive; the day is "closed" strictly after that, so a settlement and a reveal never
///         share a timestamp. No ciphertext drives a branch, a revert or an event field. Day totals are never granted
///         to a player. Publication is two-stage: reveal marks handles publicly decryptable, publish stores the
///         clear values only with a valid KMS proof (FHE.checkSignatures).
contract SecretLeague is ZamaEthereumConfig, ILeagueHook {
    /// @notice Factions 0, 1, 2. Combat-neutral: a faction only decides where points go.
    uint8 public constant FACTIONS = 3;
    /// @notice Season length in days.
    uint8 public constant DAYS = 7;
    /// @notice Rated starts per player per season.
    uint8 public constant MAX_STARTS = 10;

    /// @notice Why `credit` ignored a settlement. Codes 1-4 are stable for event consumers.
    enum SkipReason {
        None,
        Unrated, // 1: no startRated for this match id
        AlreadyCredited, // 2
        WrongPlayer, // 3: seat A is not the player who registered the match
        Late, // 4: settled after dayEnd(day) + GRACE
        NoGrant // 5: the game did not grant the total to this contract
    }

    /// @notice A match registered by `startRated`. `day` is the rated day, fixed at registration.
    struct Rated {
        address player;
        uint8 day;
        bool credited;
    }

    /// @dev Encrypted running totals of one day, and their clear values once published.
    struct Day {
        euint32[3] points;
        euint16[3] counts; // distinct picking addresses per faction (max 65,535)
        uint32[3] clearPoints;
        uint16[3] clearCounts;
    }

    /// @dev One player's daily picks, faction points, and the clear points once published.
    struct Player {
        euint8[7] picks;
        euint32[3] points;
        uint32[3] clearPoints;
    }

    /// @notice The BlindFightV6 game whose settlements credit this league.
    address public immutable GAME;
    /// @notice Day length in seconds.
    uint64 public immutable DAY;
    /// @notice Seconds after a day ends during which its rated matches may still settle.
    uint64 public immutable GRACE;
    /// @notice May start the season, once. Has no access to any ciphertext.
    // solhint-disable-next-line immutable-vars-naming
    address public immutable owner;
    /// @notice Block time of startSeason; 0 before the season starts.
    uint64 public seasonStart;

    /// @notice Rated match registry, keyed by BlindFightV6 match id.
    mapping(uint256 matchId => Rated entry) public rated;
    /// @notice Rated starts used by a player (max MAX_STARTS per season).
    mapping(address player => uint8 used) public starts;
    /// @notice Bit d is set when the player picked a faction on day d.
    mapping(address player => uint8 mask) public pickedMask;
    /// @notice Every address that picked at least once, in first-pick order.
    address[] public players;
    /// @notice Bit d is set once day d is revealed.
    uint8 public revealedMask;
    /// @notice Bit d is set once day d is published.
    uint8 public publishedMask;
    /// @notice The player's faction points are publicly decryptable.
    mapping(address player => bool revealed) public playerRevealed;
    /// @notice The player's clear faction points are stored.
    mapping(address player => bool published) public playerPublished;

    Day[7] internal _days;
    mapping(address player => Player state) internal _players;

    /// @notice The owner started the season.
    /// @param start seasonStart.
    /// @param day Day length in seconds.
    event SeasonStarted(uint64 start, uint64 day);
    /// @notice A player locked a faction for a day.
    /// @param player Picker.
    /// @param day Day 0-6.
    /// @param handle Encrypted faction; only the player can decrypt it.
    event FactionPicked(address indexed player, uint8 indexed day, bytes32 handle);
    /// @notice A player registered a match as rated.
    /// @param player Seat A.
    /// @param matchId Match id.
    /// @param day Rated day.
    /// @param startsUsed Starts used, this one included.
    event RatedStarted(address indexed player, uint256 indexed matchId, uint8 day, uint8 startsUsed);
    /// @notice A match total was added to the player's faction of the rated day.
    /// @param player Seat A.
    /// @param matchId Match id.
    /// @param day Rated day.
    event Credited(address indexed player, uint256 indexed matchId, uint8 day);
    /// @notice A settlement was ignored. The match itself stays settled.
    /// @param matchId Match id.
    /// @param reason Why (see SkipReason).
    event CreditSkipped(uint256 indexed matchId, SkipReason reason);
    /// @notice Day totals are publicly decryptable.
    /// @param day Day 0-6.
    /// @param ptsHandles Point totals 0-2.
    /// @param countHandles Pick counts 0-2.
    event DayRevealed(uint8 indexed day, bytes32[3] ptsHandles, bytes32[3] countHandles);
    /// @notice KMS-verified day totals are stored.
    /// @param day Day 0-6.
    /// @param pts Point totals 0-2.
    /// @param counts Pick counts 0-2.
    event DayPublished(uint8 indexed day, uint32[3] pts, uint16[3] counts);
    /// @notice Faction points of these players are publicly decryptable.
    /// @param players The batch.
    event PlayersRevealed(address[] players);
    /// @notice KMS-verified faction points of these players are stored.
    /// @param players The batch.
    event PlayersPublished(address[] players);

    /// @notice Caller is not the owner.
    error NotOwner();
    /// @notice Caller of `credit` is not GAME.
    error NotGame();
    /// @notice The day length is zero.
    error InvalidDayLength();
    /// @notice GAME does not implement league hook version 1.
    error UnsupportedGame();
    /// @notice GAME does not send its settlements to this league.
    error GameNotLinked();
    /// @notice The season has not started.
    error NotStarted();
    /// @notice The season has already started.
    error AlreadyStarted();
    /// @notice All seven days have ended.
    error SeasonOver();
    /// @notice Day index is not 0-6.
    error InvalidDay();
    /// @notice The encrypted input has no proof.
    error MissingProof();
    /// @notice The caller already picked today.
    error AlreadyPicked();
    /// @notice The caller (or a batch member) never picked, or did not pick today.
    error NoPick();
    /// @notice The caller used all MAX_STARTS rated starts.
    error NoStartsLeft();
    /// @notice The match id is already rated.
    error AlreadyRated();
    /// @notice The match is not the caller's active Bot match without reports.
    error NotFreshBotMatch();
    /// @notice The day (or the season) is not closed yet.
    error TooEarly();
    /// @notice Reveal has not run for this day or player.
    error NotRevealed();
    /// @notice The day is already revealed.
    error AlreadyRevealed();
    /// @notice The day or player is already published.
    error AlreadyPublished();
    /// @notice The batch is empty, or `pts` is not 3 values per player.
    error LengthMismatch();

    /// @notice Deploy an unstarted league for `game`.
    /// @param game BlindFightV6 address (must report LEAGUE_HOOK_VERSION 1).
    /// @param dayLen Day length in seconds (> 0).
    /// @param grace Settlement grace after each day, in seconds (may be 0).
    constructor(address game, uint64 dayLen, uint64 grace) {
        if (dayLen == 0) revert InvalidDayLength();
        if (BlindFightV6(game).LEAGUE_HOOK_VERSION() != 1) revert UnsupportedGame();
        GAME = game;
        DAY = dayLen;
        GRACE = grace;
        owner = msg.sender;
    }

    // ================================================================ season

    /// @notice Start the 7-day season now. Owner only, once, and only when GAME points its hook at this league.
    ///         Deploy scripts never call it.
    function startSeason() external {
        if (msg.sender != owner) revert NotOwner();
        if (seasonStart != 0) revert AlreadyStarted();
        if (BlindFightV6(GAME).league() != address(this)) revert GameNotLinked();
        seasonStart = uint64(block.timestamp);
        emit SeasonStarted(seasonStart, DAY);
    }

    /// @notice Lock today's secret faction, once per day. Values above 2 count as faction 0.
    /// @param encFaction Encrypted euint8 faction bound to this contract and the caller.
    /// @param proof Input proof of `encFaction` (required).
    function pickFaction(externalEuint8 encFaction, bytes calldata proof) external {
        uint8 d = _activeDay();
        if (proof.length == 0) revert MissingProof();
        uint8 mask = pickedMask[msg.sender];
        uint8 bit = uint8(1) << d;
        if (mask & bit != 0) revert AlreadyPicked();
        if (mask == 0) players.push(msg.sender);
        pickedMask[msg.sender] = mask | bit;

        euint8 faction = FHE.fromExternal(encFaction, proof);
        faction = FHE.select(FHE.lt(faction, FACTIONS), faction, FHE.asEuint8(0));
        FHE.allowThis(faction);
        FHE.allow(faction, msg.sender);
        _players[msg.sender].picks[d] = faction;

        Day storage day = _days[d];
        for (uint8 i = 0; i < FACTIONS; ++i) {
            euint16 isFaction = FHE.asEuint16(FHE.eq(faction, i)); // 1 for the picked faction, else 0
            euint16 count = day.counts[i];
            count = FHE.isInitialized(count) ? FHE.add(count, isFaction) : isFaction;
            FHE.allowThis(count);
            day.counts[i] = count;
        }
        emit FactionPicked(msg.sender, d, euint8.unwrap(faction));
    }

    /// @notice Register the caller's fresh BlindFightV6 Bot match as rated for today. Uses one of MAX_STARTS starts,
    ///         even if the match is later aborted. Requires a pick for today.
    /// @param matchId BlindFightV6 match id: Bot mode, caller in seat A, phase Active, no report yet.
    function startRated(uint256 matchId) external {
        uint8 d = _activeDay();
        if (pickedMask[msg.sender] & (uint8(1) << d) == 0) revert NoPick();
        if (starts[msg.sender] >= MAX_STARTS) revert NoStartsLeft();
        if (rated[matchId].player != address(0)) revert AlreadyRated();
        BlindFightV6.MatchView memory m = BlindFightV6(GAME).getMatch(matchId);
        bool fresh = m.mode == BlindFightV6.Mode.Bot && m.phase == BlindFightV6.Phase.Active && m.reportsDone == 0;
        if (!fresh || m.seatA != msg.sender) revert NotFreshBotMatch();
        rated[matchId] = Rated(msg.sender, d, false);
        emit RatedStarted(msg.sender, matchId, d, ++starts[msg.sender]);
    }

    /// @notice Settlement callback of GAME. Reverts only for another caller; ineligible settlements emit
    ///         CreditSkipped. GAME grants `points` to this contract for the current transaction only.
    /// @param player Seat A of the settled match.
    /// @param matchId BlindFightV6 match id.
    /// @param points Encrypted D5 match total (wins and losses both credit).
    function credit(address player, uint256 matchId, euint16 points) external {
        if (msg.sender != GAME) revert NotGame();
        Rated storage r = rated[matchId];
        SkipReason reason = _skipReason(r, player, points);
        if (reason != SkipReason.None) {
            emit CreditSkipped(matchId, reason);
            return;
        }
        r.credited = true;
        Player storage p = _players[player];
        Day storage day = _days[r.day];
        euint8 faction = p.picks[r.day];
        euint32 points32 = FHE.asEuint32(points);
        euint32 zero = FHE.asEuint32(0);
        for (uint8 i = 0; i < FACTIONS; ++i) {
            euint32 add = FHE.select(FHE.eq(faction, i), points32, zero);
            euint32 mine = p.points[i];
            mine = FHE.isInitialized(mine) ? FHE.add(mine, add) : add;
            FHE.allowThis(mine);
            FHE.allow(mine, player);
            p.points[i] = mine;
            // The first day total gets its own handle (add 0), so the player's grant on `add` never covers it.
            euint32 total = day.points[i];
            total = FHE.isInitialized(total) ? FHE.add(total, add) : FHE.add(add, uint32(0));
            FHE.allowThis(total);
            day.points[i] = total;
        }
        emit Credited(player, matchId, r.day);
    }

    // ================================================================ reveal and publish

    /// @notice Anyone, once per day, after the day is closed: make its 3 point and 3 count totals publicly
    ///         decryptable. Empty totals become fresh encrypted zeros.
    /// @param d Day 0-6.
    function revealDay(uint8 d) external {
        if (d >= DAYS) revert InvalidDay();
        _requireClosed(d);
        uint8 bit = uint8(1) << d;
        if (revealedMask & bit != 0) revert AlreadyRevealed();
        revealedMask |= bit;
        Day storage day = _days[d];
        bytes32[3] memory pointHandles;
        bytes32[3] memory countHandles;
        for (uint8 i = 0; i < FACTIONS; ++i) {
            if (!FHE.isInitialized(day.points[i])) day.points[i] = _freshZero32();
            if (!FHE.isInitialized(day.counts[i])) day.counts[i] = _freshZero16();
            FHE.makePubliclyDecryptable(day.points[i]);
            FHE.makePubliclyDecryptable(day.counts[i]);
            pointHandles[i] = euint32.unwrap(day.points[i]);
            countHandles[i] = euint16.unwrap(day.counts[i]);
        }
        emit DayRevealed(d, pointHandles, countHandles);
    }

    /// @notice Anyone, once: store a revealed day's clear totals with the KMS proof.
    /// @param d Day 0-6.
    /// @param pts Faction point totals 0-2.
    /// @param counts Faction pick counts 0-2.
    /// @param proof KMS decryption proof over the handles [points 0-2, counts 0-2].
    function publishDay(uint8 d, uint32[3] calldata pts, uint16[3] calldata counts, bytes calldata proof) external {
        if (d >= DAYS) revert InvalidDay();
        uint8 bit = uint8(1) << d;
        if (revealedMask & bit == 0) revert NotRevealed();
        if (publishedMask & bit != 0) revert AlreadyPublished();
        Day storage day = _days[d];
        bytes32[] memory handles = new bytes32[](2 * FACTIONS);
        for (uint8 i = 0; i < FACTIONS; ++i) {
            handles[i] = euint32.unwrap(day.points[i]);
            handles[FACTIONS + i] = euint16.unwrap(day.counts[i]);
        }
        FHE.checkSignatures(handles, abi.encode(pts, counts), proof);
        publishedMask |= bit;
        day.clearPoints = pts;
        day.clearCounts = counts;
        emit DayPublished(d, pts, counts);
    }

    /// @notice Anyone, after day 6 is closed: make each listed player's 3 faction points publicly decryptable.
    ///         Already revealed players are skipped. Players without credit get fresh encrypted zeros.
    /// @param batch Addresses that picked at least once (see `players`).
    function revealPlayers(address[] calldata batch) external {
        _requireClosed(DAYS - 1);
        for (uint256 k = 0; k < batch.length; ++k) {
            address a = batch[k];
            if (pickedMask[a] == 0) revert NoPick();
            if (playerRevealed[a]) continue;
            playerRevealed[a] = true;
            euint32[3] storage pts = _players[a].points;
            for (uint8 i = 0; i < FACTIONS; ++i) {
                if (!FHE.isInitialized(pts[i])) {
                    pts[i] = _freshZero32();
                    FHE.allow(pts[i], a);
                }
                FHE.makePubliclyDecryptable(pts[i]);
            }
        }
        emit PlayersRevealed(batch);
    }

    /// @notice Anyone, once per player: store revealed players' clear faction points with the KMS proof.
    ///         A failed proof reverts the whole call, including the writes below.
    /// @param batch Revealed, unpublished players, each once.
    /// @param pts 3 values per player in batch order: [a0, a1, a2, b0, b1, b2, ...].
    /// @param proof KMS decryption proof over the same handles in the same order.
    function publishPlayers(address[] calldata batch, uint32[] calldata pts, bytes calldata proof) external {
        if (batch.length == 0 || pts.length != batch.length * FACTIONS) revert LengthMismatch();
        bytes32[] memory handles = new bytes32[](pts.length);
        for (uint256 k = 0; k < batch.length; ++k) {
            address a = batch[k];
            if (!playerRevealed[a]) revert NotRevealed();
            if (playerPublished[a]) revert AlreadyPublished(); // also catches a repeat inside the batch
            playerPublished[a] = true;
            Player storage p = _players[a];
            for (uint8 i = 0; i < FACTIONS; ++i) {
                handles[k * FACTIONS + i] = euint32.unwrap(p.points[i]);
                p.clearPoints[i] = pts[k * FACTIONS + i];
            }
        }
        // Packed uint32[] pads each element to 32 bytes without a length: the flat word list checkSignatures expects.
        FHE.checkSignatures(handles, abi.encodePacked(pts), proof);
        emit PlayersPublished(batch);
    }

    // ================================================================ views

    /// @notice Today's day index.
    /// @return day 0-6; 0 before the start, 6 after the season.
    /// @return active True only while a day is running.
    function currentDay() public view returns (uint8 day, bool active) {
        if (seasonStart == 0) return (0, false);
        uint256 elapsed = (block.timestamp - seasonStart) / DAY;
        return elapsed < DAYS ? (uint8(elapsed), true) : (DAYS - 1, false);
    }

    /// @notice End of a day (exclusive). Credits for day d are accepted until dayEnd(d) + GRACE inclusive.
    /// @param d Day 0-6.
    /// @return Unix seconds; meaningless before the start.
    function dayEnd(uint8 d) public view returns (uint64) {
        return seasonStart + (uint64(d) + 1) * DAY;
    }

    /// @notice Number of addresses in `players`.
    /// @return Count of addresses that picked at least once.
    function playerCount() external view returns (uint256) {
        return players.length;
    }

    /// @notice Everything the client needs for one player.
    /// @param player Address to read.
    /// @return pts Encrypted faction points 0-2 (zero handle before the first credit).
    /// @return todayFaction Encrypted faction of today (zero handle without a pick or outside the season).
    /// @return startsUsed Rated starts used.
    /// @return picked Picked-days bitmask (bit d = day d).
    function myHandles(
        address player
    ) external view returns (bytes32[3] memory pts, bytes32 todayFaction, uint8 startsUsed, uint8 picked) {
        Player storage p = _players[player];
        for (uint8 i = 0; i < FACTIONS; ++i) pts[i] = euint32.unwrap(p.points[i]);
        (uint8 d, bool active) = currentDay();
        if (active) todayFaction = euint8.unwrap(p.picks[d]);
        return (pts, todayFaction, starts[player], pickedMask[player]);
    }

    /// @notice A player's encrypted faction of one day.
    /// @param player Address to read.
    /// @param d Day 0-6.
    /// @return Handle; zero without a pick or if `d` > 6.
    function factionOf(address player, uint8 d) external view returns (bytes32) {
        return d < DAYS ? euint8.unwrap(_players[player].picks[d]) : bytes32(0);
    }

    /// @notice Encrypted day totals, in publishDay proof order.
    /// @param d Day 0-6.
    /// @return pts Point totals 0-2 (zero handle before the first credit, or if `d` > 6).
    /// @return counts Pick counts 0-2 (zero handle before the first pick, or if `d` > 6).
    function dayHandles(uint8 d) external view returns (bytes32[3] memory pts, bytes32[3] memory counts) {
        if (d >= DAYS) return (pts, counts);
        for (uint8 i = 0; i < FACTIONS; ++i) {
            pts[i] = euint32.unwrap(_days[d].points[i]);
            counts[i] = euint16.unwrap(_days[d].counts[i]);
        }
    }

    /// @notice Published day totals.
    /// @param d Day 0-6.
    /// @return published False before publishDay or if `d` > 6 (values are then zero).
    /// @return pts Point totals 0-2.
    /// @return counts Distinct picking addresses per faction.
    function dayResult(uint8 d) external view returns (bool published, uint32[3] memory pts, uint16[3] memory counts) {
        if (d >= DAYS) return (false, pts, counts);
        return (publishedMask & (uint8(1) << d) != 0, _days[d].clearPoints, _days[d].clearCounts);
    }

    /// @notice Published faction points of a player.
    /// @param player Address to read.
    /// @return published False before publishPlayers (values are then zero).
    /// @return pts Faction points 0-2.
    function playerResult(address player) external view returns (bool published, uint32[3] memory pts) {
        return (playerPublished[player], _players[player].clearPoints);
    }

    // ================================================================ helpers

    function _activeDay() internal view returns (uint8 d) {
        if (seasonStart == 0) revert NotStarted();
        bool active;
        (d, active) = currentDay();
        if (!active) revert SeasonOver();
    }

    /// @dev True strictly after the last second at which day `d` still accepts credit.
    function _closed(uint8 d) internal view returns (bool) {
        return block.timestamp > uint256(dayEnd(d)) + GRACE;
    }

    function _requireClosed(uint8 d) internal view {
        if (seasonStart == 0) revert NotStarted();
        if (!_closed(d)) revert TooEarly();
    }

    function _skipReason(Rated storage r, address player, euint16 points) internal view returns (SkipReason) {
        if (r.player == address(0)) return SkipReason.Unrated;
        if (r.credited) return SkipReason.AlreadyCredited;
        if (r.player != player) return SkipReason.WrongPlayer;
        if (_closed(r.day)) return SkipReason.Late;
        if (!FHE.isAllowed(points, address(this))) return SkipReason.NoGrant;
        return SkipReason.None;
    }

    /// @dev Encrypted zeros with distinct handles: identical trivial encryptions in the same block can share a
    ///      handle, and this project keeps every handle in one public-decrypt request distinct.
    function _freshZero32() internal returns (euint32 z) {
        z = FHE.and(FHE.randEuint32(), uint32(0));
        FHE.allowThis(z);
    }

    function _freshZero16() internal returns (euint16 z) {
        z = FHE.and(FHE.randEuint16(), uint16(0));
        FHE.allowThis(z);
    }
}
