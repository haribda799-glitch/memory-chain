# Security Policy

## Supported Scope & Production Deployment

| Component | Location / Address | Verification |
| :--- | :--- | :--- |
| **Permaweb Frontend** | [https://memorychain.ar.io](https://memorychain.ar.io) | Arweave Permaweb (current manifest: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90`) |
| **`MemoryChainCore` (Vyper 0.4.3)** | [`0xB5467c3189907428a7feD5F7cb6C084AE8d743B2`](https://basescan.org/address/0xB5467c3189907428a7feD5F7cb6C084AE8d743B2) | Base Mainnet (`8453`) — exact match verified in [`deployments/base-mainnet-verification`](./deployments/base-mainnet-verification) |
| **`ModerationModule` (Vyper 0.4.3)** | [`0xc25e0a5d32ded38ae39ebdae9323287460bf7426`](https://basescan.org/address/0xc25e0a5d32ded38ae39ebdae9323287460bf7426) | Base Mainnet (`8453`) — exact match verified in [`deployments/base-mainnet-verification`](./deployments/base-mainnet-verification) |
| **Council Safe Multisig (Owner & Treasury)** | [`0x4C28A82cAafdaD1B8AfbC9d7aBF3a411fE2a768c`](https://basescan.org/address/0x4C28A82cAafdaD1B8AfbC9d7aBF3a411fE2a768c) | Base Mainnet (`8453`) |

Security reports apply to the production Base Mainnet smart contracts (`src/MemoryChainCore.vy`, `src/ModerationModule.vy`), the Permaweb React/Vite application (`frontend/src`), and the Permaweb build/deployment tooling (`frontend/scripts/deploy-permaweb.mjs`).

---

## Protocol & Smart Contract Security Model

Memory Chain contracts are written in **Vyper `0.4.3`** (`evm-version: cancun`) and prioritize minimal mutable state and predictable execution:

- **Multisig Governance & 2-Step Ownership Transfer:** Contract ownership and treasury control on Base Mainnet are assigned to the **Council Safe Multisig** (`0x4C28A82cAafdaD1B8AfbC9d7aBF3a411fE2a768c`). Ownership transitions require an explicit two-step handshake (`propose_owner` followed by `accept_ownership` from the pending owner).
- **48-Hour Timelock on Moderation Upgrades:** Replacing `moderation_module` (`ModerationModule.vy`) is governed by a **48-hour timelock** (`TIMELOCK_DELAY = 172800` seconds) with ABI staticcall probing (`_verify_moderation_module`), a 7-day execution grace window (`TIMELOCK_GRACE_PERIOD = 604800` seconds), and owner cancellation support.
- **Pull-over-Push Withdrawals with Reentrancy Protection:** User-facing payable functions (`create_memorial`, `light_candle`) do not perform external ETH transfers during execution. Accumulated fees are withdrawn separately by the Safe Multisig via `withdraw()`, which checks `msg.sender == self.owner`, carries Vyper's `@nonreentrant` guard, and forwards the contract balance to `self.treasury` via `raw_call`.
- **Immutable Provenance & Bounded Configuration:** Memorial `owner`, `arweave_uri`, `pet_name`, and `created_at` cannot be altered or deleted after creation. Protocol fees (`creation_fee`, `candle_price`) are constrained on-chain within `[0.0001 ETH, 0.01 ETH]`, pause switches (`creation_paused`, `candles_paused`) are granular, and state updates execute in O(1) gas without unbounded loops or dynamic storage arrays.
- **Stateless Moderation Rules:** Community thresholds (`ModerationModule.vy`) are pure deterministic calculations using ceiling division and a minimum user quorum (`MIN_COMMUNITY_QUORUM = 20`), with admin oversight (`dismiss_reports`, `force_ban`, `unban_memorial`) gated to `self.owner`.

---

## Frontend & Arweave Permaweb Security Controls

The static client hosted on the Arweave Permaweb applies defense-in-depth protections for untrusted decentralized metadata, media uploads, and Web3 wallet flows:

- **Strict Arweave Identifier Validation:** On-chain `_arweave_uri` pointers and `metadata.image` values are validated against the canonical 43-character Base64URL Arweave TX ID pattern (`^[A-Za-z0-9_-]{43}$`) via `ar://` or trusted gateways. Arbitrary `http://`, `https://`, `data:`, and `javascript:` URLs from untrusted payloads are rejected, and external provenance links route to `https://viewblock.io/arweave/tx/<txId>` only when valid.
- **Safe JSON Metadata Fetching & Schema Sanitization:** `fetchSafeArweaveJson` rejects HTML and SVG MIME types (`text/html`, `image/svg+xml`), aborts streaming responses exceeding **64 KB** (`65536` bytes), and applies a **5-second** timeout. `sanitizeMemorialMetadata` normalizes plain objects, caps string field lengths, and strictly validates arrays and nested attribute objects.
- **UI Fault Isolation & Route Hardening:** Each card in gallery and owner views is wrapped in an isolated `<CardErrorBoundary>`. The root `ErrorBoundary` hides stack traces in production builds, and memorial detail routes validate positive integer IDs (`/^[1-9]\d*$/`) before querying contracts.
- **Bounded RPC & Metadata Loading:** Gallery reads use batched `multicall` queries with reverse pagination (24 entries per page) and bounded metadata fetch concurrency, skipping metadata fetches for banned or non-public records.
- **Network & Wallet State Integrity:** Contract writes and read hooks explicitly pin Base Mainnet (`chainId: 8453`), verifying and switching networks before transaction submission. Active wallet selection is unified through `useActiveWallet`, embedded private key export is permitted only when the displayed address matches the active Privy embedded wallet, drafts are scoped by wallet owner, and logout clears local caches and sets a session disconnect guard (`mc_manual_disconnect`).
- **Media Upload Hardening & Privacy Headers:** Image uploads allow only raster formats (`JPEG`, `PNG`, `WebP`, `GIF`, `AVIF`, `BMP`) verified by magic bytes and reject `image/svg+xml` or `<svg`/`<?xml` signatures (`isSvgOrXmlBuffer`). `frontend/index.html` sets `<meta name="referrer" content="no-referrer" />`.
- **Permaweb Deployment Pipeline Protection (`deploy-permaweb.mjs`):** Rejects symbolic links and verifies `fs.realpathSync` containment inside `frontend/dist/`, enforces the `<= 95 KB` free-tier size cap, validates all cached and returned bundler TX IDs (`result.id === id` and 43-character format), and signs ANS-104 DataItems with an ephemeral in-memory key rather than committing long-lived Arweave JWK keys.

---

## Responsible Disclosure

If you discover a potential security vulnerability in the smart contracts, frontend application, or deployment scripts:

1. **Do not** disclose the issue publicly in GitHub Issues, Pull Requests, or public forums before it has been reviewed and mitigated.
2. Submit a private report through **GitHub Security Advisories**:
   - Navigate to the repository's **Security** tab -> **Advisories** -> [**Report a vulnerability**](https://github.com/haribda799-glitch/memory-chain/security/advisories/new).
3. Include as much context as possible so we can reproduce and assess the issue quickly:
   - Affected contract, module, or UI flow
   - Clear reproduction steps or minimal test case
   - Potential impact and suggested remediation (if available)

Reports are reviewed promptly, and confirmed findings are coordinated privately ahead of any on-chain governance action or Permaweb release.
