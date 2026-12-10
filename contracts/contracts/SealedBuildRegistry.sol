// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

// SKELETON: final design pending architecture review (context/10-build/research/12-sol-arch-review.md)

/// @title SealedBuildRegistry
/// @notice Design-agnostic skeleton. A match has two players. Each player submits one
///         encrypted build: 5 card slots as euint8, sealed by one input proof.
///         Only the owner (and this contract) may decrypt a build.
contract SealedBuildRegistry is ZamaEthereumConfig {
    uint8 public constant SLOTS = 5;

    struct Match {
        address playerA;
        address playerB;
        euint8[5] buildA; // private to A
        euint8[5] buildB; // private to B
    }

    uint256 public matchCount;
    mapping(uint256 => Match) private _matches;

    event MatchCreated(uint256 indexed id, address indexed creator);
    event BuildSubmitted(uint256 indexed id, address indexed player, bool isPlayerA);

    error UnknownMatch();
    error AlreadySubmitted();
    error MatchFull();
    error NotAPlayer();

    function createMatch() external returns (uint256 id) {
        id = ++matchCount;
        emit MatchCreated(id, msg.sender);
    }

    /// @notice Submit an encrypted build. First distinct caller is A, second is B.
    /// @dev v0.14: fromExternal does not grant access, so we allowThis + allow(player) per slot.
    function submitBuild(uint256 id, externalEuint8[5] calldata cards, bytes calldata inputProof) external {
        if (id == 0 || id > matchCount) revert UnknownMatch();
        Match storage m = _matches[id];
        if (msg.sender == m.playerA || msg.sender == m.playerB) revert AlreadySubmitted();

        bool isA;
        if (m.playerA == address(0)) {
            m.playerA = msg.sender;
            isA = true;
        } else if (m.playerB == address(0)) {
            m.playerB = msg.sender;
        } else {
            revert MatchFull();
        }

        // BUG FIX: the draft used an uninitialised `euint8[5] storage slot;` pointer
        // (does not compile / would alias storage slot 0). Write through the struct member.
        for (uint256 i = 0; i < SLOTS; i++) {
            euint8 c = FHE.fromExternal(cards[i], inputProof);
            FHE.allowThis(c);
            FHE.allow(c, msg.sender);
            if (isA) m.buildA[i] = c;
            else m.buildB[i] = c;
        }
        emit BuildSubmitted(id, msg.sender, isA);
    }

    function players(uint256 id) external view returns (address a, address b) {
        Match storage m = _matches[id];
        return (m.playerA, m.playerB);
    }

    /// @notice Handles of `player`'s build. Handles are not secret; ACL protects the values.
    function buildHandles(uint256 id, address player) public view returns (euint8[5] memory out) {
        Match storage m = _matches[id];
        if (player != address(0)) {
            if (player == m.playerA) return m.buildA;
            if (player == m.playerB) return m.buildB;
        }
        revert NotAPlayer();
    }

    /// @notice Caller's own build handles.
    /// @dev BUG FIX: the draft called `this.buildHandles`, which makes msg.sender the contract.
    function myBuild(uint256 id) external view returns (euint8[5] memory) {
        return buildHandles(id, msg.sender);
    }
}
