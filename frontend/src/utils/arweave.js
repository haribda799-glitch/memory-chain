// ============================================================
// Memory Chain — Permanent Arweave Upload via ANS-104 + ArDrive Turbo
// ============================================================
//
// How permanent Arweave uploads work in Memory Chain (Testnet & Mainnet):
// 1. Photos are downscaled & compressed by `photoPipeline.js` (and guarded here) to `<= 95_000` bytes
//    (~95 KB), and NFT metadata JSON is ~1 KB.
// 2. ArDrive Turbo (`https://upload.ardrive.io/v1/tx`) subsidizes 100% of signed ANS-104 DataItems
//    under 100 KB (`winc = 0`, 0 credits required).
// 3. In the browser, `createAndSignAns104DataItem` generates an ephemeral secp256k1 keypair
//    (`SignatureType = 3`, Ethereum ANS-104), serializes the Arweave tags in Apache Avro zig-zag
//    binary format, computes the SHA-384 Arweave `deepHash` over the 8-part ANS-104 tuple, signs it
//    with EIP-191 (`personal_sign`), and POSTs the binary DataItem to `https://upload.ardrive.io/v1/tx`.
// 4. Every memorial receives a real, permanent 43-character Arweave transaction ID (`ar://<txId>`)
//    that resolves on ANY device worldwide via `https://turbo-gateway.com/<txId>` (instant 0s cache)
//    and `https://arweave.net/<txId>` (L1 settlement), with `localStorage` used ONLY as an instant
//    0ms optimistic cache on the creator's device right after minting.
// ============================================================

import Arweave from 'arweave';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { hexToBytes } from 'viem';

const ArweaveClass = Arweave.default || Arweave;

export const arweave = ArweaveClass.init({
  host: 'arweave.net',
  port: 443,
  protocol: 'https',
});

export const MOCK_MODE = false;
export const TURBO_UPLOAD_URL = 'https://upload.ardrive.io/v1/tx';
export const TURBO_FREE_MAX_BYTES = 100 * 1024; // 100 KB free ANS-104 limit on ArDrive Turbo
export const MAX_TURBO_PHOTO_BYTES = 95_000;    // <= 95 KB target for image payload

// Primary gateway (`turbo-gateway.com`) serves ANS-104 DataItems at 0ms immediately after upload
// AND serves all settled Arweave L1 transactions; `arweave.net` and `g8way.io` serve as trusted fallbacks.
export const ARWEAVE_GATEWAY = 'https://turbo-gateway.com';
export const ARWEAVE_L1_GATEWAY = 'https://arweave.net';
export const ARWEAVE_G8WAY_GATEWAY = 'https://g8way.io';
export const TRUSTED_ARWEAVE_GATEWAYS = Object.freeze([
  ARWEAVE_GATEWAY,
  ARWEAVE_L1_GATEWAY,
  ARWEAVE_G8WAY_GATEWAY,
]);
export const ARWEAVE_EXPLORER_BASE_URL = 'https://viewblock.io/arweave/tx';
export const ARWEAVE_TX_ID_RE = /^[A-Za-z0-9_-]{43}$/;
export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif',
  'image/bmp',
]);

const _env =
  (typeof import.meta !== 'undefined' && import.meta.env) ||
  (typeof process !== 'undefined' && process.env) ||
  {};
const ALLOW_LEGACY_MOCK =
  !_env.PROD && String(_env.NODE_ENV || '').toLowerCase() !== 'production';

// ── Optimistic cache (0ms local read right after minting) + Legacy mock support ──
const MOCK_STORAGE_PREFIX = 'mc_mock_ar_';
const OPTIMISTIC_STORAGE_PREFIX = 'mc_opt_ar_';
const mockMemoryStore = new Map();       // legacy mockId -> data URL / JSON string
const optimisticMemoryStore = new Map(); // real Arweave txId -> data URL / JSON string
const validatedMetadataCache = new Map(); // txId -> sanitized memorial metadata JSON (session-bounded)
const MAX_VALIDATED_META_CACHE = 200;

export function isMockTxId(txId) {
  return typeof txId === 'string' && /^mock_[A-Za-z0-9_-]+$/.test(txId);
}

function jsonToDataUrl(json) {
  return `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
}

export const TESTNET_TEMPORARY_STORAGE_NOTICE =
  'This memorial was created on testnet with temporary storage. Its photo and story are only available on the device where it was created.';

const MOCK_PLACEHOLDER_METADATA = JSON.stringify({
  name: 'Memorial',
  description: '',
  epitaph: '',
  image: '',
  attributes: [],
  isTemporaryStoragePlaceholder: true,
  temporaryStorageNotice: TESTNET_TEMPORARY_STORAGE_NOTICE,
});

/** Extracts the raw 43-char Arweave txId from `ar://...`, trusted gateway URLs, or plain ID. */
export function extractArweaveTxId(uriOrId) {
  if (typeof uriOrId !== 'string') return '';
  const clean = uriOrId.trim();
  if (!clean) return '';
  if (/^(?:data|javascript|vbscript):/i.test(clean)) return '';

  if (/^ar:\/\//i.test(clean)) {
    const id = clean.slice(5).trim();
    if (ARWEAVE_TX_ID_RE.test(id) || (ALLOW_LEGACY_MOCK && isMockTxId(id))) {
      return id;
    }
    return '';
  }

  if (/^https?:\/\//i.test(clean)) {
    const gatewayMatch = clean.match(
      /^https?:\/\/(?:[\w-]+\.)?(?:arweave\.net|turbo-gateway\.com|g8way\.io|ar-io\.dev)\/([A-Za-z0-9_-]{43})(?:[/?#].*)?$/i
    );
    return gatewayMatch ? gatewayMatch[1] : '';
  }

  if (ARWEAVE_TX_ID_RE.test(clean) || (ALLOW_LEGACY_MOCK && isMockTxId(clean))) {
    return clean;
  }
  return '';
}

export function isValidArweaveTxId(uriOrId) {
  const id = extractArweaveTxId(uriOrId);
  return ARWEAVE_TX_ID_RE.test(id);
}

function getOptimisticCacheEntry(txId) {
  if (!txId || !ARWEAVE_TX_ID_RE.test(txId)) return '';
  const mem = optimisticMemoryStore.get(txId);
  if (mem) return mem;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      return window.localStorage.getItem(`${OPTIMISTIC_STORAGE_PREFIX}${txId}`) || '';
    } catch {
      return '';
    }
  }
  return '';
}

function setOptimisticCacheEntry(txId, value) {
  if (!txId || !ARWEAVE_TX_ID_RE.test(txId) || !value) return;
  optimisticMemoryStore.set(txId, value);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(`${OPTIMISTIC_STORAGE_PREFIX}${txId}`, value);
    } catch {
      // If localStorage is full, prune older optimistic cache entries (`mc_opt_ar_*`) and retry once
      try {
        const keysToRemove = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(OPTIMISTIC_STORAGE_PREFIX)) keysToRemove.push(k);
        }
        keysToRemove.slice(0, Math.ceil(keysToRemove.length / 2)).forEach((k) => {
          try { window.localStorage.removeItem(k); } catch {}
        });
        window.localStorage.setItem(`${OPTIMISTIC_STORAGE_PREFIX}${txId}`, value);
      } catch {
        // In-memory optimisticMemoryStore still holds the entry for this session
      }
    }
  }
}

export function clearOptimisticArweaveCache() {
  optimisticMemoryStore.clear();
  mockMemoryStore.clear();
  validatedMetadataCache.clear();
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (
        k &&
        (k.startsWith(OPTIMISTIC_STORAGE_PREFIX) ||
          k.startsWith(EPITAPH_TX_STORAGE_PREFIX) ||
          k.startsWith('mc_epitaph_'))
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => {
      try {
        window.localStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
  } catch {
    // ignore storage access errors
  }
}

function resolveMockUrl(txId) {
  let stored = mockMemoryStore.get(txId);
  if (!stored && typeof window !== 'undefined' && window.localStorage) {
    try {
      stored =
        window.localStorage.getItem(`${MOCK_STORAGE_PREFIX}${txId}`) ||
        window.localStorage.getItem(`${MOCK_STORAGE_PREFIX}text_${txId}`);
    } catch {
      stored = null;
    }
  }
  if (!stored) return jsonToDataUrl(MOCK_PLACEHOLDER_METADATA);
  return stored.startsWith('data:') ? stored : jsonToDataUrl(stored);
}

/**
 * Returns a strictly validated, fetchable URL for an Arweave transaction ID or `ar://` URI.
 * - Rejects arbitrary external `http(s)://` and `data:` URIs.
 * - Checks the local optimistic cache first (0ms after minting while gateways index the tx).
 * - Handles legacy `mock_...` IDs only outside production.
 * - Otherwise returns the permanent gateway URL (`https://turbo-gateway.com/<txId>`).
 */
export function getArweaveUrl(txId, { preferGateway = false } = {}) {
  const normalizedId = extractArweaveTxId(txId);
  if (!normalizedId) return '';

  if (ALLOW_LEGACY_MOCK && isMockTxId(normalizedId)) {
    return resolveMockUrl(normalizedId);
  }
  if (!ARWEAVE_TX_ID_RE.test(normalizedId)) return '';

  if (!preferGateway) {
    const cached = getOptimisticCacheEntry(normalizedId);
    if (cached) {
      return cached.startsWith('data:') ? cached : jsonToDataUrl(cached);
    }
  }

  return `${ARWEAVE_GATEWAY}/${normalizedId}`;
}

/** Returns the direct L1 `https://arweave.net/<txId>` URL for secondary fallback. */
export function getArweaveFallbackUrl(txId) {
  const normalizedId = extractArweaveTxId(txId);
  if (!ARWEAVE_TX_ID_RE.test(normalizedId)) return '';
  return `${ARWEAVE_L1_GATEWAY}/${normalizedId}`;
}

/**
 * Returns the ordered list of strictly validated, trusted gateway URLs (and optional optimistic cache)
 * for an Arweave transaction ID or `ar://` URI, enabling resilient multi-gateway fallback.
 */
export function getArweaveGatewayUrls(
  txId,
  { includeOptimisticCache = true, imageOnlyCache = false } = {}
) {
  const normalizedId = extractArweaveTxId(txId);
  if (!normalizedId) return [];

  if (ALLOW_LEGACY_MOCK && isMockTxId(normalizedId)) {
    const mockUrl = resolveMockUrl(normalizedId);
    return mockUrl ? [mockUrl] : [];
  }
  if (!ARWEAVE_TX_ID_RE.test(normalizedId)) return [];

  const urls = [];
  if (includeOptimisticCache) {
    const cached = getOptimisticCacheEntry(normalizedId);
    if (cached) {
      if (imageOnlyCache) {
        if (/^data:image\/(?:jpeg|png|webp|gif|avif|bmp);base64,/i.test(cached)) {
          urls.push(cached);
        }
      } else {
        urls.push(cached.startsWith('data:') ? cached : jsonToDataUrl(cached));
      }
    }
  }

  for (const gateway of TRUSTED_ARWEAVE_GATEWAYS) {
    urls.push(`${gateway}/${normalizedId}`);
  }
  return urls;
}

/** Returns a safe ViewBlock Arweave explorer URL for validated 43-char transaction IDs. */
export function getArweaveExplorerUrl(txId) {
  const normalizedId = extractArweaveTxId(txId);
  if (!ARWEAVE_TX_ID_RE.test(normalizedId)) return '';
  return `${ARWEAVE_EXPLORER_BASE_URL}/${normalizedId}`;
}

/**
 * Resolves `metadata.image` to ordered candidate URLs across trusted Arweave gateways
 * (`turbo-gateway.com` -> `arweave.net` -> `g8way.io`) plus safe optimistic image cache.
 */
export function resolveSafeArweaveImageCandidates(rawImage) {
  if (typeof rawImage !== 'string') return [];
  const trimmed = rawImage.trim();
  if (!trimmed) return [];
  return getArweaveGatewayUrls(trimmed, { includeOptimisticCache: true, imageOnlyCache: true });
}

/**
 * Resolves `metadata.image` strictly to a validated Arweave gateway URL or own optimistic cache.
 * Blocks non-strings, external URLs, and arbitrary `data:` / `javascript:` payloads.
 */
export function resolveSafeArweaveImageUrl(rawImage) {
  const candidates = resolveSafeArweaveImageCandidates(rawImage);
  return candidates[0] || '';
}

/**
 * Normalizes and validates untrusted Arweave memorial JSON metadata against expected types and bounds.
 */
export function sanitizeMemorialMetadata(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

  const safeStr = (val, maxLen = 500) => {
    if (typeof val === 'string') return val.trim().slice(0, maxLen);
    if (typeof val === 'number' && Number.isFinite(val)) return String(val).trim().slice(0, maxLen);
    return '';
  };

  const rawImageCandidate =
    typeof raw.image === 'string'
      ? raw.image.trim()
      : typeof raw.photo_url === 'string'
        ? raw.photo_url.trim()
        : typeof raw.photoUrl === 'string'
          ? raw.photoUrl.trim()
          : '';
  const safeImage = resolveSafeArweaveImageUrl(rawImageCandidate) ? rawImageCandidate : '';

  const attributes = Array.isArray(raw.attributes)
    ? raw.attributes
        .slice(0, 32)
        .filter((a) => a && typeof a === 'object' && !Array.isArray(a))
        .map((a) => {
          const traitType = safeStr(a.trait_type, 64);
          if (!traitType) return null;
          const value = safeStr(a.value, 500);
          const displayType = safeStr(a.display_type, 32);
          return displayType
            ? { trait_type: traitType, value, display_type: displayType }
            : { trait_type: traitType, value };
        })
        .filter(Boolean)
    : [];

  return {
    name: safeStr(raw.name, 200),
    description: safeStr(raw.description, 2000),
    epitaph: safeStr(raw.epitaph, 2000),
    bio: safeStr(raw.bio, 2000),
    message: safeStr(raw.message, 2000),
    story: safeStr(raw.story, 2000),
    species: safeStr(raw.species, 64),
    breed: safeStr(raw.breed, 128),
    category: safeStr(raw.category, 64),
    birth_year: safeStr(raw.birth_year, 16),
    passing_year: safeStr(raw.passing_year, 16),
    image: safeImage,
    isTemporaryStoragePlaceholder: Boolean(raw.isTemporaryStoragePlaceholder),
    attributes,
  };
}

/**
 * Checks leading bytes of an image buffer for SVG / XML / HTML signatures.
 */
export function isSvgOrXmlBuffer(buffer) {
  let bytes = null;
  if (buffer instanceof Uint8Array) {
    bytes = buffer;
  } else if (buffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(buffer);
  } else if (ArrayBuffer.isView(buffer)) {
    bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  if (!bytes || bytes.byteLength === 0) return false;
  const sample = bytes.subarray(0, Math.min(bytes.byteLength, 512));
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(sample)
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (!head.startsWith('<')) return false;
  return (
    /^<(?:\?xml|!doctype|svg\b|html\b|script\b|--)/.test(head) ||
    head.includes('<svg')
  );
}

/**
 * Safely fetches and sanitizes JSON metadata from Arweave with trusted gateway fallback,
 * strict Content-Type checks, timeout, and streaming byte-size abort (`maxBytes` default 64 KB).
 */
export async function fetchSafeArweaveJson(
  txId,
  { maxBytes = 65_536, timeoutMs = 5000, signal: externalSignal, fetchImpl } = {}
) {
  const normalizedId = extractArweaveTxId(txId);
  if (!normalizedId) return null;

  const actualFetch = fetchImpl || fetch;
  const useSessionCache = !fetchImpl;

  if (
    useSessionCache &&
    ARWEAVE_TX_ID_RE.test(normalizedId) &&
    validatedMetadataCache.has(normalizedId)
  ) {
    return validatedMetadataCache.get(normalizedId);
  }

  const candidateUrls = getArweaveGatewayUrls(txId, {
    includeOptimisticCache: true,
    imageOnlyCache: false,
  });
  if (candidateUrls.length === 0) return null;

  const cacheValidated = (sanitized) => {
    if (useSessionCache && ARWEAVE_TX_ID_RE.test(normalizedId) && sanitized) {
      if (validatedMetadataCache.size >= MAX_VALIDATED_META_CACHE) {
        const oldestKey = validatedMetadataCache.keys().next().value;
        if (oldestKey !== undefined) validatedMetadataCache.delete(oldestKey);
      }
      validatedMetadataCache.set(normalizedId, sanitized);
    }
    return sanitized;
  };

  for (const url of candidateUrls) {
    if (url.startsWith('data:application/json')) {
      try {
        const commaIdx = url.indexOf(',');
        if (commaIdx === -1) continue;
        const header = url.slice(0, commaIdx);
        const encoded = url.slice(commaIdx + 1);
        const rawText = header.includes(';base64')
          ? atob(encoded)
          : decodeURIComponent(encoded);
        if (utf8Encoder.encode(rawText).byteLength > maxBytes) continue;
        return cacheValidated(sanitizeMemorialMetadata(JSON.parse(rawText)));
      } catch {
        continue;
      }
    }

    if (externalSignal?.aborted) return null;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onExternalAbort = () => controller?.abort();
    if (externalSignal && controller) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const res = await actualFetch(url, {
        ...(controller ? { signal: controller.signal } : {}),
        headers: { Accept: 'application/json, text/plain' },
      });
      if (!res || !res.ok) continue;

      const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
      if (ct) {
        if (
          ct.includes('text/html') ||
          ct.includes('svg') ||
          ct.includes('xml') ||
          ct.includes('javascript')
        ) {
          controller?.abort();
          return null;
        }
        if (
          !ct.includes('application/json') &&
          !ct.includes('text/plain') &&
          !ct.includes('application/octet-stream')
        ) {
          controller?.abort();
          return null;
        }
      }

      const clRaw = res.headers?.get?.('content-length');
      if (clRaw !== null && clRaw !== undefined && clRaw !== '') {
        const cl = Number(clRaw);
        if (Number.isFinite(cl) && cl > maxBytes) {
          controller?.abort();
          return null;
        }
      }

      let text = '';
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            try { await reader.cancel(); } catch {}
            controller?.abort();
            return null;
          }
          chunks.push(value);
        }
        const combined = concatUint8Arrays(...chunks);
        text = new TextDecoder('utf-8').decode(combined);
      } else {
        text = await res.text();
        if (utf8Encoder.encode(text).byteLength > maxBytes) return null;
      }

      const parsed = JSON.parse(text);
      return cacheValidated(sanitizeMemorialMetadata(parsed));
    } catch {
      continue;
    } finally {
      if (timer) clearTimeout(timer);
      if (externalSignal && onExternalAbort) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  return null;
}

// ── Per-memorial epitaph cache ───────────────────────────────
export const EPITAPH_TX_STORAGE_PREFIX = 'mc_epitaph_tx_';

export function getEpitaphStorageKeyForTx(metadataTxId) {
  return `${EPITAPH_TX_STORAGE_PREFIX}${metadataTxId}`;
}

function persistEpitaphForTx(metadataTxId, metadata) {
  const userEpitaph = typeof metadata?.bio === 'string' ? metadata.bio.trim() : '';
  if (!metadataTxId || !userEpitaph) return;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(getEpitaphStorageKeyForTx(metadataTxId), userEpitaph);
  } catch {
    // ignore storage quota errors
  }
}

// ============================================================
// ANS-104 DataItem Construction & Signing (Browser + Node WebCrypto)
// ============================================================

const utf8Encoder = new TextEncoder();

function concatUint8Arrays(...arrays) {
  let totalLength = 0;
  for (let i = 0; i < arrays.length; i += 1) {
    totalLength += arrays[i].byteLength;
  }
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < arrays.length; i += 1) {
    result.set(arrays[i], offset);
    offset += arrays[i].byteLength;
  }
  return result;
}

async function webCryptoDigest(algorithm, data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digestBuffer = await crypto.subtle.digest(algorithm, bytes);
  return new Uint8Array(digestBuffer);
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Computes the Arweave ANS-104 `deepHash` (SHA-384 recursive merkle-like digest)
 * using native WebCrypto (`crypto.subtle.digest('SHA-384', ...)`).
 */
export async function computeAns104DeepHash(chunk) {
  if (Array.isArray(chunk)) {
    const listTag = concatUint8Arrays(
      utf8Encoder.encode('list'),
      utf8Encoder.encode(String(chunk.length))
    );
    let acc = await webCryptoDigest('SHA-384', listTag);
    for (let i = 0; i < chunk.length; i += 1) {
      const childHash = await computeAns104DeepHash(chunk[i]);
      acc = await webCryptoDigest('SHA-384', concatUint8Arrays(acc, childHash));
    }
    return acc;
  }
  const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
  const blobTag = concatUint8Arrays(
    utf8Encoder.encode('blob'),
    utf8Encoder.encode(String(bytes.byteLength))
  );
  const taggedHash = concatUint8Arrays(
    await webCryptoDigest('SHA-384', blobTag),
    await webCryptoDigest('SHA-384', bytes)
  );
  return webCryptoDigest('SHA-384', taggedHash);
}

/** Encodes a non-negative integer as an Apache Avro zig-zag variable-length integer. */
function encodeAvroZigZagVarInt(value) {
  let z = (value << 1) ^ (value >> 31);
  const out = [];
  while ((z & ~0x7f) !== 0) {
    out.push((z & 0x7f) | 0x80);
    z >>>= 7;
  }
  out.push(z & 0x7f);
  return new Uint8Array(out);
}

/**
 * Serializes `[{ name, value }]` tags into the ANS-104 Apache Avro binary array format.
 */
export function serializeAns104Tags(tags = []) {
  const validTags = (tags || []).filter(
    (t) => t && String(t.name || '').trim() && t.value !== undefined && t.value !== null
  );
  if (validTags.length === 0) return new Uint8Array(0);

  const chunks = [encodeAvroZigZagVarInt(validTags.length)];
  for (let i = 0; i < validTags.length; i += 1) {
    const nameBytes = utf8Encoder.encode(String(validTags[i].name));
    const valueBytes = utf8Encoder.encode(String(validTags[i].value));
    chunks.push(
      encodeAvroZigZagVarInt(nameBytes.byteLength),
      nameBytes,
      encodeAvroZigZagVarInt(valueBytes.byteLength),
      valueBytes
    );
  }
  // Terminating 0x00 marks the end of the Avro array block
  chunks.push(new Uint8Array([0]));
  return concatUint8Arrays(...chunks);
}

function writeUint64LE(value) {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, BigInt(value), true);
  return buf;
}

// Reuse a single ephemeral secp256k1 keypair per browser session for signing ANS-104 DataItems
let sessionEphemeralPrivateKey = null;
function getSessionEphemeralPrivateKey() {
  if (!sessionEphemeralPrivateKey) {
    sessionEphemeralPrivateKey = generatePrivateKey();
  }
  return sessionEphemeralPrivateKey;
}

/**
 * Builds and signs a binary ANS-104 DataItem (`SignatureType = 3`, Ethereum secp256k1).
 *
 * @param {{
 *   dataBytes: Uint8Array | ArrayBuffer,
 *   tags?: Array<{ name: string, value: string }>,
 *   privateKey?: `0x${string}`,
 * }} params
 * @returns {Promise<{ id: string, rawBytes: Uint8Array, byteLength: number }>}
 */
export async function createAndSignAns104DataItem(firstArg, secondTags) {
  const isOptionsObject =
    firstArg &&
    !(firstArg instanceof Uint8Array) &&
    !(firstArg instanceof ArrayBuffer) &&
    typeof firstArg === 'object' &&
    'dataBytes' in firstArg;
  const dataBytes = isOptionsObject ? firstArg.dataBytes : firstArg;
  const tags = (isOptionsObject ? firstArg.tags : secondTags) || [];
  const privateKey = (isOptionsObject && firstArg.privateKey) || getSessionEphemeralPrivateKey();

  const payload = dataBytes instanceof Uint8Array ? dataBytes : new Uint8Array(dataBytes);
  const cleanTags = (tags || []).filter(
    (t) => t && String(t.name || '').trim() && t.value !== undefined && t.value !== null
  );
  const account = privateKeyToAccount(privateKey);
  // Uncompressed 65-byte secp256k1 public key (0x04 + 32-byte X + 32-byte Y)
  const ownerBytes = hexToBytes(account.publicKey);
  const targetBytes = new Uint8Array(0);
  const anchorBytes = new Uint8Array(0);
  const tagsBytes = serializeAns104Tags(cleanTags);

  const deepHashDigest = await computeAns104DeepHash([
    utf8Encoder.encode('dataitem'),
    utf8Encoder.encode('1'),
    utf8Encoder.encode('3'), // SignatureType 3 = Ethereum secp256k1
    ownerBytes,
    targetBytes,
    anchorBytes,
    tagsBytes,
    payload,
  ]);

  const signatureHex = await account.signMessage({
    message: { raw: deepHashDigest },
  });
  const signatureBytes = hexToBytes(signatureHex); // 65 bytes (r + s + v)

  const rawBytes = concatUint8Arrays(
    new Uint8Array([3, 0]), // uint16LE(3) = Ethereum signature type
    signatureBytes,         // 65 bytes
    ownerBytes,             // 65 bytes
    new Uint8Array([0, 0]), // target present = 0, anchor present = 0
    writeUint64LE(cleanTags.length),
    writeUint64LE(tagsBytes.byteLength),
    tagsBytes,
    payload
  );

  // Canonical ANS-104 DataItem ID is base64url(SHA-256(signatureBytes))
  const idDigest = await webCryptoDigest('SHA-256', signatureBytes);
  const id = bytesToBase64Url(idDigest);

  return {
    id,
    rawBytes,
    binary: rawBytes,
    byteLength: rawBytes.byteLength,
  };
}

/**
 * Signs `dataBytes` + `tags` as an ANS-104 DataItem and uploads it to ArDrive Turbo's
 * free bundler endpoint (`https://upload.ardrive.io/v1/tx`, free for items <= 100 KB).
 *
 * @param {Uint8Array | ArrayBuffer} dataBytes
 * @param {Array<{ name: string, value: string }>} tags
 * @param {{ uploadUrl?: string, fetchImpl?: typeof fetch }} options
 * @returns {Promise<string>} Permanent 43-character Arweave transaction ID
 */
export async function uploadDataItemToTurbo(
  dataBytes,
  tags = [],
  { uploadUrl = TURBO_UPLOAD_URL, fetchImpl = fetch } = {}
) {
  const { id: computedId, rawBytes, byteLength } = await createAndSignAns104DataItem({
    dataBytes,
    tags,
  });

  if (byteLength > TURBO_FREE_MAX_BYTES) {
    throw new Error(
      `Arweave DataItem size (${(byteLength / 1024).toFixed(1)} KB) exceeds the 100 KB free bundler limit.`
    );
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetchImpl(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          Accept: 'application/json',
        },
        body: rawBytes,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`Turbo bundler HTTP ${response.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`);
      }

      const result = await response.json().catch(() => ({}));
      const txId = String(result?.id || computedId).trim();
      if (!txId || txId.length < 40) {
        throw new Error('Turbo bundler returned an invalid transaction ID');
      }
      return txId;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }
  throw lastErr || new Error('Failed to upload DataItem to Arweave via Turbo bundler');
}

/**
 * Ensures an image `File` / `Blob` fits within `maxBytes` (95,000 bytes) before uploading to Turbo.
 * Normally `photoPipeline.js` already produces a `<= 95_000` byte JPEG; this is a secondary guard
 * in case a caller passed an uncompressed or raw-fallback image.
 */
async function ensureFileUnderTurboLimit(file, maxBytes = MAX_TURBO_PHOTO_BYTES) {
  if (!file || file.size <= maxBytes || typeof document === 'undefined') {
    return file;
  }

  let objectUrl = '';
  let canvas = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('Image decode timeout')), 8000);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Image decode error'));
      };
      el.src = objectUrl;
    });

    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh) return file;

    const dims = [800, 720, 640, 560, 480];
    const qualities = [0.76, 0.66, 0.56, 0.46];

    for (const dim of dims) {
      const scale = Math.min(1, dim / Math.max(nw, nh));
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(nw * scale));
      canvas.height = Math.max(1, Math.round(nh * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      for (const q of qualities) {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
        if (blob && blob.size <= maxBytes) {
          canvas.width = 0;
          canvas.height = 0;
          canvas = null;
          const base = String(file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
          return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
        }
      }
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  } catch (err) {
    console.warn('[Arweave] Secondary compression guard note:', err?.message || err);
  } finally {
    if (canvas) {
      try {
        canvas.width = 0;
        canvas.height = 0;
      } catch {}
    }
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch {}
    }
  }
  return file;
}

function arrayBufferToDataUrl(buffer, mime = 'image/jpeg') {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * Permanently uploads an image `File` (`<= 95 KB`) to Arweave as a signed ANS-104 DataItem
 * via ArDrive Turbo (`https://upload.ardrive.io/v1/tx`), and primes the local optimistic cache
 * so the image renders at 0ms on the creator's device while gateways index the transaction.
 *
 * @param {File} file - The prepared image file (`<= 95 KB`)
 * @param {Object[]} extraTags - Optional extra Arweave tags `[{ name, value }]`
 * @returns {Promise<string>} Permanent 43-character Arweave transaction ID
 */
export async function uploadToArweave(file, extraTags = []) {
  if (!file || file.size === 0) {
    throw new Error('Cannot upload an empty file to Arweave');
  }

  const initialMime = String(file.type || '').toLowerCase();
  if (
    initialMime.includes('svg') ||
    (initialMime && !ALLOWED_IMAGE_MIMES.has(initialMime)) ||
    /\.svgz?$/i.test(file.name || '')
  ) {
    throw new Error('Unsupported image format. SVG and XML files are not allowed.');
  }

  const readyFile = await ensureFileUnderTurboLimit(file, MAX_TURBO_PHOTO_BYTES);
  const readyMime = String(readyFile.type || '').toLowerCase();
  if (
    readyMime.includes('svg') ||
    (readyMime && !ALLOWED_IMAGE_MIMES.has(readyMime))
  ) {
    throw new Error('Unsupported image format. SVG and XML files are not allowed.');
  }

  const imageBuffer = await readyFile.arrayBuffer();
  if (isSvgOrXmlBuffer(imageBuffer)) {
    throw new Error('SVG and XML files are not allowed.');
  }

  const contentType = readyMime && ALLOWED_IMAGE_MIMES.has(readyMime) ? readyMime : 'image/jpeg';

  const tags = [
    { name: 'Content-Type', value: contentType },
    { name: 'App-Name', value: 'MemoryChain' },
    ...extraTags.map(({ name, value }) => ({ name: String(name), value: String(value) })),
  ];

  console.log(
    '[Arweave] Uploading photo DataItem to ArDrive Turbo…',
    readyFile.name || 'photo.jpg',
    `(${(imageBuffer.byteLength / 1024).toFixed(1)} KB)`
  );

  const txId = await uploadDataItemToTurbo(imageBuffer, tags);

  // Prime the optimistic local cache (used only to avoid gateway indexing latency right after mint)
  try {
    const optimisticDataUrl = arrayBufferToDataUrl(imageBuffer, contentType);
    setOptimisticCacheEntry(txId, optimisticDataUrl);
  } catch (cacheErr) {
    console.warn('[Arweave] Optimistic photo cache note:', cacheErr?.message || cacheErr);
  }

  console.log('[Arweave] Photo permanently uploaded. TxID:', txId);
  return txId;
}

/**
 * Permanently uploads NFT metadata JSON (`~1 KB`) to Arweave as a signed ANS-104 DataItem
 * via ArDrive Turbo (`https://upload.ardrive.io/v1/tx`), and primes the local optimistic cache.
 *
 * @param {Object} metadata - The JSON metadata object
 * @returns {Promise<string>} Permanent 43-character Arweave transaction ID
 */
export async function uploadJsonToArweave(metadata) {
  const jsonString = JSON.stringify(metadata);
  const metadataBytes = utf8Encoder.encode(jsonString);

  const tags = [
    { name: 'Content-Type', value: 'application/json' },
    { name: 'App-Name', value: 'MemoryChain' },
  ];

  console.log(
    '[Arweave] Uploading metadata DataItem to ArDrive Turbo…',
    `(${(metadataBytes.byteLength / 1024).toFixed(2)} KB)`
  );

  const txId = await uploadDataItemToTurbo(metadataBytes, tags);

  // Prime optimistic cache for 0ms reads right after minting + persist per-memorial epitaph backup
  setOptimisticCacheEntry(txId, jsonString);
  persistEpitaphForTx(txId, metadata);

  console.log('[Arweave] Metadata permanently uploaded. TxID:', txId);
  return txId;
}

/**
 * Year of a date value. ISO strings (YYYY-MM-DD) are sliced directly: `new Date('YYYY-MM-DD')` parses as UTC
 * midnight, so getFullYear() returns the previous year for Jan 1 in negative-UTC timezones.
 */
function yearFromDate(date) {
  if (!date) return '';
  const str = String(date);
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 4);
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.getFullYear().toString();
}

/**
 * Build NFT-standard metadata JSON for a pet memorial.
 * Follows OpenSea / ERC-721 metadata standard.
 *
 * - image: `ar://<imageTxId>` permanent Arweave URI
 * - description: "A Brief Memory" form field (epitaph)
 * - birth_year / passing_year: top-level for fast parsing + in attributes[]
 */
export function buildNftMetadata({
  petName,
  description = '',
  birthDate = '',
  memorialDate = '',
  birthYear = '',
  passingYear = '',
  species = '',
  breed = '',
  imageTxId = '',
  videoTxId = '',
  ownerAddress = '',
}) {
  const resolvedBirthYear = birthYear
    ? birthYear.toString()
    : yearFromDate(birthDate);

  const resolvedPassingYear = passingYear
    ? passingYear.toString()
    : yearFromDate(memorialDate);

  const imageUrl = !imageTxId
    ? ''
    : isMockTxId(imageTxId)
      ? (mockMemoryStore.get(imageTxId) || '')
      : `ar://${extractArweaveTxId(imageTxId)}`;

  const cleanUserEpitaph = typeof description === 'string' ? description.trim() : '';
  const finalEpitaph =
    cleanUserEpitaph ||
    `In loving memory of ${petName}. Forever on the blockchain.`;

  // Persist custom user-entered epitaph so it always takes priority over generic fallback
  if (typeof window !== 'undefined' && window.localStorage && petName && cleanUserEpitaph) {
    try {
      window.localStorage.setItem(
        `mc_epitaph_${String(petName).trim().toLowerCase()}`,
        cleanUserEpitaph
      );
    } catch {
      // ignore storage quota errors
    }
  }

  const metadata = {
    name: `Memorial: ${petName}`,
    description: finalEpitaph,
    epitaph: cleanUserEpitaph || finalEpitaph,
    ...(cleanUserEpitaph ? { bio: cleanUserEpitaph } : {}),
    ...(species ? { species } : {}),
    ...(breed ? { breed } : {}),
    image: imageUrl,
    external_url: '',
    ...(resolvedBirthYear   ? { birth_year:   resolvedBirthYear   } : {}),
    ...(resolvedPassingYear ? { passing_year: resolvedPassingYear } : {}),
    attributes: [
      { trait_type: 'Pet Name', value: petName },
      ...(cleanUserEpitaph ? [{ trait_type: 'Epitaph', value: cleanUserEpitaph }] : []),
      ...(species ? [{ trait_type: 'Species', value: species }] : []),
      ...(breed   ? [{ trait_type: 'Breed',   value: breed   }] : []),
      ...(resolvedBirthYear
        ? [{ trait_type: 'Birth Year', value: resolvedBirthYear }]
        : []),
      ...(birthDate
        ? [{ trait_type: 'Birth Date', display_type: 'date', value: Math.floor(new Date(birthDate).getTime() / 1000) }]
        : []),
      ...(resolvedPassingYear
        ? [{ trait_type: 'Passing Year', value: resolvedPassingYear }]
        : []),
      ...(memorialDate
        ? [{ trait_type: 'Memorial Date', display_type: 'date', value: Math.floor(new Date(memorialDate).getTime() / 1000) }]
        : []),
      ...(ownerAddress
        ? [{ trait_type: 'Owner', value: ownerAddress }]
        : []),
    ],
  };

  if (videoTxId && !isMockTxId(videoTxId)) {
    metadata.animation_url = `ar://${extractArweaveTxId(videoTxId)}`;
  }

  return metadata;
}
