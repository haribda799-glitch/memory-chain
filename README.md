# Memory Chain

An open-source, personal, non-commercial Web3 project for creating permanent digital memorials for beloved pets. Anyone can use the live application or deploy their own instance from this repository.

## Live Deployment & Contracts

- **Live App (ArNS Permaweb):** [https://memorychain.ar.io](https://memorychain.ar.io)
- **Current Permaweb Manifest TX ID:** `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90`
  - Arweave Gateway: [`https://arweave.net/78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90/`](https://arweave.net/78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90/)
  - Turbo Gateway: [`https://turbo-gateway.com/78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90/`](https://turbo-gateway.com/78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90/)
- **Security Policy & Responsible Disclosure:** See [`SECURITY.md`](./SECURITY.md)

### Base Mainnet (`Chain ID: 8453`)

| Component | Address | Explorer |
| :--- | :--- | :--- |
| **`MemoryChainCore` (Vyper 0.4.3)** | `0xB5467c3189907428a7feD5F7cb6C084AE8d743B2` | [BaseScan](https://basescan.org/address/0xB5467c3189907428a7feD5F7cb6C084AE8d743B2) |
| **`ModerationModule` (Vyper 0.4.3)** | `0xc25e0a5d32ded38ae39ebdae9323287460bf7426` | [BaseScan](https://basescan.org/address/0xc25e0a5d32ded38ae39ebdae9323287460bf7426) |
| **Council Safe Multisig (Owner & Treasury)** | `0x4C28A82cAafdaD1B8AfbC9d7aBF3a411fE2a768c` | [BaseScan](https://basescan.org/address/0x4C28A82cAafdaD1B8AfbC9d7aBF3a411fE2a768c) |

---

## Architecture

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Smart Contracts** | Vyper `0.4.3` on Base Mainnet (`8453`) | `MemoryChainCore.vy` stores immutable memorial pointers (`owner`, `pet_name`, `arweave_uri`), tribute candle timers, weighted community reports, and Safe Multisig governance with a 48-hour timelock for `ModerationModule.vy` upgrades. |
| **Permanent Media & Metadata** | Arweave via ArDrive Turbo (`upload.ardrive.io/v1/tx`) | Client-side raster compression (`<= 95 KB`) and JSON metadata signed as ANS-104 DataItems with ephemeral keys—requiring no persistent Arweave JWK key in the browser. |
| **Permaweb Hosting** | React 19, Vite 8, Tailwind CSS 4 | Static client bundled with automatic chunk splitting (`<= 90 KB` per chunk / `<= 95 KB` per asset) via `frontend/vite.config.js` and published as an Arweave Path Manifest (`v0.2.0`) under `memorychain.ar.io`. |
| **Authentication & Wallets** | Privy v3, Reown (WalletConnect), Wagmi v3, Viem v2 | Email login with non-custodial Privy embedded wallets alongside external Web3 wallets via Reown/WalletConnect and `.well-known/walletconnect.json` domain verification. |

---

## Repository Structure

```text
memory-chain/
├── src/
│   ├── MemoryChainCore.vy               # Core registry, candles, fees, Safe governance & timelock
│   └── ModerationModule.vy              # Stateless community moderation rules
├── tests/                               # Moccasin + Titanoboa smart contract test suite
├── script/                              # Contract deployment & Safe proposal scripts
├── deployments/
│   └── base-mainnet-verification/       # Sourcify / Blockscout exact-match artifacts
├── frontend/
│   ├── public/.well-known/              # WalletConnect domain verification metadata
│   ├── scripts/deploy-permaweb.mjs      # Permaweb ANS-104 bundler & manifest uploader
│   ├── src/
│   │   ├── components/                  # React pages, modals, ErrorBoundary, CardErrorBoundary
│   │   ├── config/                      # Base chain RPC fallbacks & contract ABIs/addresses
│   │   ├── hooks/                       # useActiveWallet, candle & modal hooks
│   │   └── utils/                       # Arweave validation/sanitizer, multicall loader, photo pipeline
│   └── vite.config.js                   # Permaweb <= 90 KB chunk splitter
├── docs/
│   ├── arns-setup.md                    # ArNS / Permaweb deployment guide
│   └── PERMAWEB_BACKLOG.md              # Frontend release & maintenance log
├── moccasin.toml                        # Moccasin compiler and network config
├── README.md
└── SECURITY.md                          # Security model & responsible disclosure
```

---

## Local Development & Verification

### Prerequisites

- **Node.js `20+`** (frontend build, lint, tests, and Permaweb packaging)
- **Python `3.11–3.13`** with `uv` or `pip` (optional, for compiling/testing Vyper contracts via Moccasin)

### Frontend (React + Vite)

```bash
cd frontend
npm ci --legacy-peer-deps

# Start local dev server
npm run dev

# Run unit & security utility tests
node --test src/utils/photoPipeline.test.js

# Run linter (oxlint)
npm run lint

# Build production bundle (dist/index.html + dist/404.html, chunks <= 90 KB)
npm run build

# Verify Permaweb manifest packaging and <= 95 KB file limits without uploading
node scripts/deploy-permaweb.mjs --dry-run
```

For Permaweb and ArNS deployment steps, see [`docs/arns-setup.md`](./docs/arns-setup.md).

### Smart Contracts (Vyper + Moccasin)

```bash
uv venv --python 3.13 .venv
source .venv/bin/activate
uv pip install moccasin vyper==0.4.3 snekmate

# Compile contracts
mox compile

# Run Titanoboa test suite
mox test -v
```

Environment variable templates for local contract work live in [`.env.example`](./.env.example). Never commit `.env` or private keys.

---

## Security & License

- **Security:** See [`SECURITY.md`](./SECURITY.md) for the protocol security model and private vulnerability reporting via GitHub Security Advisories.
- **License:** MIT (as declared in [`src/MemoryChainCore.vy`](./src/MemoryChainCore.vy) and [`src/ModerationModule.vy`](./src/ModerationModule.vy)).
