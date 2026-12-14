// SecretLeague ABI (generated from artifacts/contracts/SecretLeague.sol/SecretLeague.json) and the BlindFightV6
// views the league SDK reads. Source of truth: contracts/client/league-abi.ts; mirror byte-for-byte to
// game/src/chain/sdk/league-abi.ts.
export const SECRET_LEAGUE_ABI = [
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "game",
        "type": "address"
      },
      {
        "internalType": "uint64",
        "name": "dayLen",
        "type": "uint64"
      },
      {
        "internalType": "uint64",
        "name": "grace",
        "type": "uint64"
      }
    ],
    "stateMutability": "nonpayable",
    "type": "constructor"
  },
  {
    "inputs": [],
    "name": "AlreadyPicked",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "AlreadyPublished",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "AlreadyRated",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "AlreadyRevealed",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "AlreadyStarted",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "GameNotLinked",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "InvalidDay",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "InvalidDayLength",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "InvalidKMSSignatures",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "LengthMismatch",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "MissingProof",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NoPick",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NoStartsLeft",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NotFreshBotMatch",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NotGame",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NotOwner",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NotRevealed",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "NotStarted",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "SeasonOver",
    "type": "error"
  },
  {
    "inputs": [
      {
        "internalType": "bytes32",
        "name": "handle",
        "type": "bytes32"
      },
      {
        "internalType": "address",
        "name": "sender",
        "type": "address"
      }
    ],
    "name": "SenderNotAllowedToUseHandle",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "TooEarly",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "UnsupportedGame",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "ZamaProtocolUnsupported",
    "type": "error"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "uint256",
        "name": "matchId",
        "type": "uint256"
      },
      {
        "indexed": false,
        "internalType": "enum SecretLeague.SkipReason",
        "name": "reason",
        "type": "uint8"
      }
    ],
    "name": "CreditSkipped",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "address",
        "name": "player",
        "type": "address"
      },
      {
        "indexed": true,
        "internalType": "uint256",
        "name": "matchId",
        "type": "uint256"
      },
      {
        "indexed": false,
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      }
    ],
    "name": "Credited",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      },
      {
        "indexed": false,
        "internalType": "uint32[3]",
        "name": "pts",
        "type": "uint32[3]"
      },
      {
        "indexed": false,
        "internalType": "uint16[3]",
        "name": "counts",
        "type": "uint16[3]"
      }
    ],
    "name": "DayPublished",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      },
      {
        "indexed": false,
        "internalType": "bytes32[3]",
        "name": "ptsHandles",
        "type": "bytes32[3]"
      },
      {
        "indexed": false,
        "internalType": "bytes32[3]",
        "name": "countHandles",
        "type": "bytes32[3]"
      }
    ],
    "name": "DayRevealed",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "address",
        "name": "player",
        "type": "address"
      },
      {
        "indexed": true,
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      },
      {
        "indexed": false,
        "internalType": "bytes32",
        "name": "handle",
        "type": "bytes32"
      }
    ],
    "name": "FactionPicked",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": false,
        "internalType": "address[]",
        "name": "players",
        "type": "address[]"
      }
    ],
    "name": "PlayersPublished",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": false,
        "internalType": "address[]",
        "name": "players",
        "type": "address[]"
      }
    ],
    "name": "PlayersRevealed",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": false,
        "internalType": "bytes32[]",
        "name": "handlesList",
        "type": "bytes32[]"
      },
      {
        "indexed": false,
        "internalType": "bytes",
        "name": "abiEncodedCleartexts",
        "type": "bytes"
      }
    ],
    "name": "PublicDecryptionVerified",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "address",
        "name": "player",
        "type": "address"
      },
      {
        "indexed": true,
        "internalType": "uint256",
        "name": "matchId",
        "type": "uint256"
      },
      {
        "indexed": false,
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      },
      {
        "indexed": false,
        "internalType": "uint8",
        "name": "startsUsed",
        "type": "uint8"
      }
    ],
    "name": "RatedStarted",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": false,
        "internalType": "uint64",
        "name": "start",
        "type": "uint64"
      },
      {
        "indexed": false,
        "internalType": "uint64",
        "name": "day",
        "type": "uint64"
      }
    ],
    "name": "SeasonStarted",
    "type": "event"
  },
  {
    "inputs": [],
    "name": "DAY",
    "outputs": [
      {
        "internalType": "uint64",
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "DAYS",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "FACTIONS",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "GAME",
    "outputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "GRACE",
    "outputs": [
      {
        "internalType": "uint64",
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "MAX_STARTS",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "confidentialProtocolId",
    "outputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "matchId",
        "type": "uint256"
      },
      {
        "internalType": "euint16",
        "name": "points",
        "type": "bytes32"
      }
    ],
    "name": "credit",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "currentDay",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      },
      {
        "internalType": "bool",
        "name": "active",
        "type": "bool"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint8",
        "name": "d",
        "type": "uint8"
      }
    ],
    "name": "dayEnd",
    "outputs": [
      {
        "internalType": "uint64",
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint8",
        "name": "d",
        "type": "uint8"
      }
    ],
    "name": "dayHandles",
    "outputs": [
      {
        "internalType": "bytes32[3]",
        "name": "pts",
        "type": "bytes32[3]"
      },
      {
        "internalType": "bytes32[3]",
        "name": "counts",
        "type": "bytes32[3]"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint8",
        "name": "d",
        "type": "uint8"
      }
    ],
    "name": "dayResult",
    "outputs": [
      {
        "internalType": "bool",
        "name": "published",
        "type": "bool"
      },
      {
        "internalType": "uint32[3]",
        "name": "pts",
        "type": "uint32[3]"
      },
      {
        "internalType": "uint16[3]",
        "name": "counts",
        "type": "uint16[3]"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      },
      {
        "internalType": "uint8",
        "name": "d",
        "type": "uint8"
      }
    ],
    "name": "factionOf",
    "outputs": [
      {
        "internalType": "bytes32",
        "name": "",
        "type": "bytes32"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      }
    ],
    "name": "myHandles",
    "outputs": [
      {
        "internalType": "bytes32[3]",
        "name": "pts",
        "type": "bytes32[3]"
      },
      {
        "internalType": "bytes32",
        "name": "todayFaction",
        "type": "bytes32"
      },
      {
        "internalType": "uint8",
        "name": "startsUsed",
        "type": "uint8"
      },
      {
        "internalType": "uint8",
        "name": "picked",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "owner",
    "outputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "externalEuint8",
        "name": "encFaction",
        "type": "bytes32"
      },
      {
        "internalType": "bytes",
        "name": "proof",
        "type": "bytes"
      }
    ],
    "name": "pickFaction",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      }
    ],
    "name": "pickedMask",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "mask",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "playerCount",
    "outputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      }
    ],
    "name": "playerPublished",
    "outputs": [
      {
        "internalType": "bool",
        "name": "published",
        "type": "bool"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      }
    ],
    "name": "playerResult",
    "outputs": [
      {
        "internalType": "bool",
        "name": "published",
        "type": "bool"
      },
      {
        "internalType": "uint32[3]",
        "name": "pts",
        "type": "uint32[3]"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      }
    ],
    "name": "playerRevealed",
    "outputs": [
      {
        "internalType": "bool",
        "name": "revealed",
        "type": "bool"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "name": "players",
    "outputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint8",
        "name": "d",
        "type": "uint8"
      },
      {
        "internalType": "uint32[3]",
        "name": "pts",
        "type": "uint32[3]"
      },
      {
        "internalType": "uint16[3]",
        "name": "counts",
        "type": "uint16[3]"
      },
      {
        "internalType": "bytes",
        "name": "proof",
        "type": "bytes"
      }
    ],
    "name": "publishDay",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address[]",
        "name": "batch",
        "type": "address[]"
      },
      {
        "internalType": "uint32[]",
        "name": "pts",
        "type": "uint32[]"
      },
      {
        "internalType": "bytes",
        "name": "proof",
        "type": "bytes"
      }
    ],
    "name": "publishPlayers",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "publishedMask",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "matchId",
        "type": "uint256"
      }
    ],
    "name": "rated",
    "outputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      },
      {
        "internalType": "uint8",
        "name": "day",
        "type": "uint8"
      },
      {
        "internalType": "bool",
        "name": "credited",
        "type": "bool"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint8",
        "name": "d",
        "type": "uint8"
      }
    ],
    "name": "revealDay",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address[]",
        "name": "batch",
        "type": "address[]"
      }
    ],
    "name": "revealPlayers",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "revealedMask",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "seasonStart",
    "outputs": [
      {
        "internalType": "uint64",
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "matchId",
        "type": "uint256"
      }
    ],
    "name": "startRated",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "startSeason",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "player",
        "type": "address"
      }
    ],
    "name": "starts",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "used",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  }
] as const;

export const GAME_VIEW_ABI = [
  {
    "inputs": [],
    "name": "LEAGUE_HOOK_VERSION",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "id",
        "type": "uint256"
      }
    ],
    "name": "getMatch",
    "outputs": [
      {
        "components": [
          {
            "internalType": "enum BlindFightV6.Mode",
            "name": "mode",
            "type": "uint8"
          },
          {
            "internalType": "enum BlindFightV6.Phase",
            "name": "phase",
            "type": "uint8"
          },
          {
            "internalType": "address",
            "name": "seatA",
            "type": "address"
          },
          {
            "internalType": "address",
            "name": "seatB",
            "type": "address"
          },
          {
            "internalType": "uint8",
            "name": "reportsDone",
            "type": "uint8"
          },
          {
            "internalType": "uint8",
            "name": "drafted",
            "type": "uint8"
          },
          {
            "internalType": "uint8",
            "name": "winsA",
            "type": "uint8"
          },
          {
            "internalType": "uint8",
            "name": "winsB",
            "type": "uint8"
          },
          {
            "internalType": "uint8",
            "name": "lastKiller",
            "type": "uint8"
          },
          {
            "internalType": "uint8",
            "name": "round6Winner",
            "type": "uint8"
          },
          {
            "internalType": "bool",
            "name": "dealsPublished",
            "type": "bool"
          },
          {
            "internalType": "uint32",
            "name": "publicSeedClear",
            "type": "uint32"
          },
          {
            "internalType": "bool",
            "name": "scorePrepared",
            "type": "bool"
          },
          {
            "internalType": "bool",
            "name": "breakdownDisclosed",
            "type": "bool"
          },
          {
            "internalType": "uint8",
            "name": "outcome",
            "type": "uint8"
          },
          {
            "internalType": "uint64",
            "name": "openedAt",
            "type": "uint64"
          },
          {
            "internalType": "bytes32",
            "name": "publicSeed",
            "type": "bytes32"
          },
          {
            "internalType": "bytes32",
            "name": "secretSeed",
            "type": "bytes32"
          },
          {
            "internalType": "bytes32",
            "name": "privateDraws",
            "type": "bytes32"
          },
          {
            "internalType": "bytes32",
            "name": "outcomeHandle",
            "type": "bytes32"
          }
        ],
        "internalType": "struct BlindFightV6.MatchView",
        "name": "v",
        "type": "tuple"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "league",
    "outputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  }
] as const;
