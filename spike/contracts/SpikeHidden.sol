// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title SpikeHidden — idea-independent FHEVM toolchain spike (NOT game logic).
/// @notice Two players submit encrypted euint8 values. The contract compares them
///         (FHE.gt + FHE.select), draws encrypted randomness, keeps results private
///         with per-player ACL, and publishes one value through the public-decrypt
///         path verified on chain with FHE.checkSignatures.
contract SpikeHidden is ZamaEthereumConfig {
    struct Session {
        address playerA;
        address playerB;
        euint8 valueA; // private to A
        euint8 valueB; // private to B
        ebool aGreater; // private to A and B
        euint8 maxValue; // private until revealMax(); then public
        euint8 randA; // private to A (per-player draw)
        euint8 randB; // private to B (per-player draw)
        bool resolved;
        bool revealRequested;
        bool finalized;
        uint8 publicMax; // verified clear value, after finalizeMax()
    }

    uint256 public sessionCount;
    mapping(uint256 => Session) private _sessions;

    event SessionCreated(uint256 indexed id);
    event Submitted(uint256 indexed id, address indexed player);
    event Resolved(uint256 indexed id);
    event RevealRequested(uint256 indexed id, bytes32 maxHandle);
    event MaxFinalized(uint256 indexed id, uint8 clearMax);

    error UnknownSession();
    error SessionFull();
    error AlreadySubmitted();
    error NotReady();
    error AlreadyResolved();
    error RevealNotRequested();
    error AlreadyFinalized();

    function createSession() external returns (uint256 id) {
        id = ++sessionCount;
        emit SessionCreated(id);
    }

    /// @notice Submit an encrypted value. First distinct caller is A, second is B.
    function submit(uint256 id, externalEuint8 encValue, bytes calldata inputProof) external {
        if (id == 0 || id > sessionCount) revert UnknownSession();
        Session storage s = _sessions[id];
        if (msg.sender == s.playerA || msg.sender == s.playerB) revert AlreadySubmitted();

        euint8 v = FHE.fromExternal(encValue, inputProof);
        FHE.allowThis(v);
        FHE.allow(v, msg.sender);

        if (s.playerA == address(0)) {
            s.playerA = msg.sender;
            s.valueA = v;
        } else if (s.playerB == address(0)) {
            s.playerB = msg.sender;
            s.valueB = v;
        } else {
            revert SessionFull();
        }
        emit Submitted(id, msg.sender);
    }

    /// @notice Compare, select max, draw randomness. Anyone may call once both submitted.
    function resolve(uint256 id) external {
        Session storage s = _sessions[id];
        if (s.playerB == address(0)) revert NotReady();
        if (s.resolved) revert AlreadyResolved();

        ebool aGt = FHE.gt(s.valueA, s.valueB);
        euint8 mx = FHE.select(aGt, s.valueA, s.valueB);
        euint8 rA = FHE.randEuint8();
        euint8 rB = FHE.randEuint8(16); // bounded draw, upper bound must be a power of two

        FHE.allowThis(aGt);
        FHE.allow(aGt, s.playerA);
        FHE.allow(aGt, s.playerB);
        FHE.allowThis(mx);
        FHE.allowThis(rA);
        FHE.allow(rA, s.playerA);
        FHE.allowThis(rB);
        FHE.allow(rB, s.playerB);

        s.aGreater = aGt;
        s.maxValue = mx;
        s.randA = rA;
        s.randB = rB;
        s.resolved = true;
        emit Resolved(id);
    }

    /// @notice Mark the max value as publicly decryptable (step 1 of public reveal).
    function revealMax(uint256 id) external {
        Session storage s = _sessions[id];
        if (!s.resolved) revert NotReady();
        if (!s.revealRequested) {
            FHE.makePubliclyDecryptable(s.maxValue);
            s.revealRequested = true;
        }
        emit RevealRequested(id, FHE.toBytes32(s.maxValue));
    }

    /// @notice Submit the clear max + KMS decryption proof (step 2). Verified on chain.
    function finalizeMax(uint256 id, uint8 clearMax, bytes calldata decryptionProof) external {
        Session storage s = _sessions[id];
        if (!s.revealRequested) revert RevealNotRequested();
        if (s.finalized) revert AlreadyFinalized();

        bytes32[] memory hs = new bytes32[](1);
        hs[0] = FHE.toBytes32(s.maxValue); // handle comes from storage, never from the caller
        FHE.checkSignatures(hs, abi.encode(clearMax), decryptionProof); // reverts on a bad proof

        s.publicMax = clearMax;
        s.finalized = true;
        emit MaxFinalized(id, clearMax);
    }

    // ---- views (handles only; a handle is not a decryption credential) ----

    function players(uint256 id) external view returns (address a, address b) {
        Session storage s = _sessions[id];
        return (s.playerA, s.playerB);
    }

    function myValue(uint256 id) external view returns (euint8) {
        Session storage s = _sessions[id];
        return msg.sender == s.playerA ? s.valueA : s.valueB;
    }

    function handles(
        uint256 id
    ) external view returns (euint8 valueA, euint8 valueB, ebool aGreater, euint8 maxValue, euint8 randA, euint8 randB) {
        Session storage s = _sessions[id];
        return (s.valueA, s.valueB, s.aGreater, s.maxValue, s.randA, s.randB);
    }

    function status(
        uint256 id
    ) external view returns (bool resolved, bool revealRequested, bool finalized, uint8 publicMax) {
        Session storage s = _sessions[id];
        return (s.resolved, s.revealRequested, s.finalized, s.publicMax);
    }

    // ---- single-op benches for per-op gas measurement (spike only) ----

    euint8 private _benchOut;
    ebool private _benchBool;

    function benchGt(uint256 id) external {
        _benchBool = FHE.gt(_sessions[id].valueA, _sessions[id].valueB);
        FHE.allowThis(_benchBool);
    }

    function benchSelect(uint256 id) external {
        Session storage s = _sessions[id];
        _benchOut = FHE.select(s.aGreater, s.valueA, s.valueB);
        FHE.allowThis(_benchOut);
    }

    function benchRand() external {
        _benchOut = FHE.randEuint8();
        FHE.allowThis(_benchOut);
    }

    function benchAdd(uint256 id) external {
        _benchOut = FHE.add(_sessions[id].valueA, _sessions[id].valueB);
        FHE.allowThis(_benchOut);
    }
}
