import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectImageMimeFromBytes,
  preparePhotoSequentially,
  clearSessionPhotoCache,
  getPhotoCacheKey,
  cachePhotoAiResult,
  getCachedPhotoAiResult,
  MAX_SESSION_CACHE_ENTRIES,
  MAX_ARWEAVE_FREE_PHOTO_BYTES,
} from './photoPipeline.js';
import {
  createAndSignAns104DataItem,
  buildNftMetadata,
  getArweaveUrl,
  getArweaveGatewayUrls,
  getArweaveExplorerUrl,
  resolveSafeArweaveImageUrl,
  resolveSafeArweaveImageCandidates,
  sanitizeMemorialMetadata,
  fetchSafeArweaveJson,
  isValidArweaveTxId,
  ARWEAVE_GATEWAY,
  TRUSTED_ARWEAVE_GATEWAYS,
} from './arweave.js';

function makeMagicBuffer(hexBytes, totalSize = 64) {
  const out = new Uint8Array(Math.max(totalSize, hexBytes.length));
  for (let i = 0; i < hexBytes.length; i += 1) {
    out[i] = hexBytes[i];
  }
  return out.buffer;
}

test('detectImageMimeFromBytes detects JPEG, PNG, WebP, GIF, and AVIF magic bytes regardless of .jpg extension', () => {
  const fakeJpgFile = { name: '1000000214.jpg', type: 'image/jpeg' };

  // FF D8 FF -> image/jpeg
  const jpegBuf = makeMagicBuffer([0xFF, 0xD8, 0xFF, 0xE0]);
  assert.equal(detectImageMimeFromBytes(jpegBuf, fakeJpgFile), 'image/jpeg');

  // 89 50 4E 47 -> image/png
  const pngBuf = makeMagicBuffer([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  assert.equal(detectImageMimeFromBytes(pngBuf, fakeJpgFile), 'image/png');

  // 52 49 46 46 ... 57 45 42 50 -> image/webp
  const webpBuf = makeMagicBuffer([
    0x52, 0x49, 0x46, 0x46,
    0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50,
  ]);
  assert.equal(detectImageMimeFromBytes(webpBuf, fakeJpgFile), 'image/webp');

  // 47 49 46 38 -> image/gif
  const gifBuf = makeMagicBuffer([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  assert.equal(detectImageMimeFromBytes(gifBuf, fakeJpgFile), 'image/gif');

  // ISO BMFF ftypavif -> image/avif
  const avifBuf = makeMagicBuffer([
    0x00, 0x00, 0x00, 0x1C,
    0x66, 0x74, 0x79, 0x70,
    0x61, 0x76, 0x69, 0x66,
  ]);
  assert.equal(detectImageMimeFromBytes(avifBuf, fakeJpgFile), 'image/avif');
});

test('preparePhotoSequentially captures bytes at 0ms BEFORE sleep(350) so ephemeral Samsung picker streams succeed', async () => {
  clearSessionPhotoCache();
  const webpBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46,
    0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x20,
  ]);

  let streamOpen = true;
  // Close the simulated Android content://media/picker/.../1000000214 stream right after the 0ms tick
  setTimeout(() => {
    streamOpen = false;
  }, 5);

  const samsungVirtualFile = {
    name: '1000000214.jpg',
    size: webpBytes.byteLength,
    type: '',
    lastModified: 1700000214000,
    async arrayBuffer() {
      if (!streamOpen) {
        throw new Error('NotReadableError: The requested file could not be read');
      }
      return webpBytes.buffer.slice(0);
    },
  };

  const result = await preparePhotoSequentially(samsungVirtualFile, {
    wakeupDelayMs: 30,
    decode: async ({ rawDataUrl, memoryBlob }) => {
      assert.equal(memoryBlob.type, 'image/webp');
      assert.ok(rawDataUrl.startsWith('data:image/webp;base64,'));
      const fakeJpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]);
      return {
        jpegDataUrl: 'data:image/jpeg;base64,/9j/2Q==',
        jpegBlob: new Blob([fakeJpeg], { type: 'image/jpeg' }),
        width: 800,
        height: 600,
      };
    },
  });

  assert.equal(result.previewFailed, false);
  assert.equal(result.fromCache, false);
  assert.equal(result.mime, 'image/jpeg');
  assert.equal(result.previewUrl, 'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(result.uploadFile.name, '1000000214.jpg');
});

test('preparePhotoSequentially never throws when canvas decode fails on Samsung — falls back to memoryBlob and rawDataUrl', async () => {
  clearSessionPhotoCache();
  const webpBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46,
    0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50,
    0x01, 0x02, 0x03, 0x04,
  ]);
  const file = new File([webpBytes], '1000000162.jpg', {
    type: 'image/jpeg',
    lastModified: 1700000162000,
  });

  const result = await preparePhotoSequentially(file, {
    wakeupDelayMs: 0,
    decode: async () => {
      throw new Error('Image decode failed on Samsung canvas');
    },
  });

  assert.equal(result.previewFailed, false);
  assert.equal(result.usedRawFallback, true);
  assert.equal(result.mime, 'image/webp');
  assert.ok(result.previewUrl.startsWith('data:image/webp;base64,'));
  assert.equal(result.uploadFile.name, '1000000162.jpg');
  assert.equal(result.uploadFile.type, 'image/webp');
  assert.equal(result.uploadFile.size, webpBytes.byteLength);
});

test('preparePhotoSequentially preserves GIF bytes even when saved with a .jpg extension', async () => {
  clearSessionPhotoCache();
  const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
  const file = new File([gifBytes], 'downloaded_anim.jpg', {
    type: 'image/jpeg',
    lastModified: 1700000999000,
  });

  const result = await preparePhotoSequentially(file, {
    wakeupDelayMs: 0,
    decode: async () => {
      throw new Error('decode should not be called for GIF');
    },
  });

  assert.equal(result.previewFailed, false);
  assert.equal(result.mime, 'image/gif');
  assert.ok(result.previewUrl.startsWith('data:image/gif;base64,'));
  assert.equal(result.uploadFile.type, 'image/gif');
});

test('sessionPhotoCache returns cached result on repeat selection without touching Android file descriptor again and caps at 10 entries', async () => {
  clearSessionPhotoCache();
  const jpegBytes = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
  let readCount = 0;

  const file = {
    name: '1000000214.jpg',
    size: jpegBytes.byteLength,
    type: 'image/jpeg',
    lastModified: 1700000214999,
    async arrayBuffer() {
      readCount += 1;
      if (readCount > 1) {
        throw new Error('Android file descriptor closed on 2nd read');
      }
      return jpegBytes.buffer.slice(0);
    },
  };

  assert.equal(getPhotoCacheKey(file), `1000000214.jpg::${jpegBytes.byteLength}::1700000214999`);

  const first = await preparePhotoSequentially(file, {
    wakeupDelayMs: 0,
    decode: async () => ({
      jpegDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      jpegBlob: new Blob([jpegBytes], { type: 'image/jpeg' }),
      width: 400,
      height: 400,
    }),
  });
  assert.equal(first.fromCache, false);
  assert.equal(readCount, 1);

  cachePhotoAiResult(file, {
    hasPerson: false,
    hasAnimal: true,
    detectedSpecies: 'Dog',
    checkStatus: 'accepted',
  });
  assert.equal(getCachedPhotoAiResult(file)?.detectedSpecies, 'Dog');

  // 2nd selection of the same file hits sessionPhotoCache without calling file.arrayBuffer()
  const second = await preparePhotoSequentially(file, {
    wakeupDelayMs: 0,
    decode: async () => {
      throw new Error('decode should not run on cache hit');
    },
  });
  assert.equal(second.fromCache, true);
  assert.equal(readCount, 1);
  assert.equal(second.previewUrl, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(second.cachedAiResult?.detectedSpecies, 'Dog');

  // Verify LRU eviction at MAX_SESSION_CACHE_ENTRIES (10)
  for (let i = 0; i < MAX_SESSION_CACHE_ENTRIES + 2; i += 1) {
    const extraFile = new File([jpegBytes], `extra_${i}.jpg`, {
      type: 'image/jpeg',
      lastModified: 1000 + i,
    });
    await preparePhotoSequentially(extraFile, {
      wakeupDelayMs: 0,
      decode: async () => ({
        jpegDataUrl: `data:image/jpeg;base64,extra${i}`,
        jpegBlob: new Blob([jpegBytes], { type: 'image/jpeg' }),
        width: 100,
        height: 100,
      }),
    });
  }
  // Original file was evicted after 10 newer entries
  assert.equal(getCachedPhotoAiResult(file), null);
});

test('preparePhotoSequentially steps down quality/dimensions until jpegBlob.size <= 95_000 bytes (MAX_ARWEAVE_FREE_PHOTO_BYTES)', async () => {
  clearSessionPhotoCache();
  assert.equal(MAX_ARWEAVE_FREE_PHOTO_BYTES, 95_000);

  const rawJpeg = new Uint8Array(140_000);
  rawJpeg[0] = 0xFF;
  rawJpeg[1] = 0xD8;
  rawJpeg[2] = 0xFF;
  rawJpeg[3] = 0xE0;

  const file = new File([rawJpeg], 'high_detail_pet.jpg', {
    type: 'image/jpeg',
    lastModified: 1700000555000,
  });

  const attemptedCalls = [];
  const result = await preparePhotoSequentially(file, {
    wakeupDelayMs: 0,
    decode: async ({ maxDim, quality }) => {
      attemptedCalls.push({ maxDim, quality });
      // Simulate >95 KB at 0.82 and 0.72, then 68 KB at 0.62
      const simulatedSize = quality > 0.65 ? 112_000 : 68_000;
      const outBytes = new Uint8Array(simulatedSize);
      outBytes[0] = 0xFF;
      outBytes[1] = 0xD8;
      outBytes[2] = 0xFF;
      return {
        jpegDataUrl: 'data:image/jpeg;base64,/9j/compressed',
        jpegBlob: new Blob([outBytes], { type: 'image/jpeg' }),
        width: maxDim,
        height: maxDim,
      };
    },
  });

  assert.ok(attemptedCalls.length >= 2);
  assert.ok(result.uploadFile.size <= MAX_ARWEAVE_FREE_PHOTO_BYTES);
  assert.equal(result.uploadFile.size, 68_000);
});

test('createAndSignAns104DataItem builds a valid ANS-104 DataItem (SignatureType=3) and getArweaveUrl resolves via turbo-gateway.com', async () => {
  const payload = new TextEncoder().encode(JSON.stringify({ name: 'Luna', species: 'Dog' }));
  const { id, binary } = await createAndSignAns104DataItem(payload, [
    { name: 'Content-Type', value: 'application/json' },
    { name: 'App-Name', value: 'MemoryChain' },
  ]);

  // Arweave txId is 43 base64url chars (SHA-256 of 65-byte signature)
  assert.equal(id.length, 43);
  assert.match(id, /^[A-Za-z0-9_-]{43}$/);

  // ANS-104 header: bytes [0..1] = 0x03, 0x00 (little-endian SignatureType = 3, Ethereum secp256k1)
  assert.equal(binary[0], 3);
  assert.equal(binary[1], 0);
  // Byte 2 + 65 (owner uncompressed secp256k1 pubkey prefix) = 0x04
  assert.equal(binary[2 + 65], 0x04);
  assert.ok(binary.byteLength < 95_000);

  const meta = buildNftMetadata({
    petName: 'Luna',
    description: 'Forever loved',
    species: 'Dog',
    imageTxId: id,
    ownerAddress: '0x1111111111111111111111111111111111111111',
  });
  assert.equal(meta.image, `ar://${id}`);
  assert.equal(getArweaveUrl(`ar://${id}`), `${ARWEAVE_GATEWAY}/${id}`);
  assert.equal(getArweaveUrl(id), `${ARWEAVE_GATEWAY}/${id}`);
});

test('getArweaveUrl, isValidArweaveTxId, and resolveSafeArweaveImageUrl reject arbitrary http(s), data, and javascript URLs', () => {
  const validId = 'WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g';
  assert.equal(isValidArweaveTxId(validId), true);
  assert.equal(isValidArweaveTxId(`ar://${validId}`), true);
  assert.equal(getArweaveUrl(`https://arweave.net/${validId}`), `${ARWEAVE_GATEWAY}/${validId}`);
  assert.equal(getArweaveExplorerUrl(validId), `https://viewblock.io/arweave/tx/${validId}`);

  for (const bad of [
    'https://evil.com/payload.json',
    'http://evil.com/tracker',
    'data:text/html,<script>alert(1)</script>',
    'javascript:alert(1)',
    'ar://not-a-valid-tx-id',
    '../../../etc/passwd',
    12345,
    null,
  ]) {
    assert.equal(getArweaveUrl(bad), '');
    assert.equal(resolveSafeArweaveImageUrl(bad), '');
    assert.equal(isValidArweaveTxId(bad), false);
    assert.equal(getArweaveExplorerUrl(bad), '');
  }
});

test('sanitizeMemorialMetadata normalizes hostile non-string/non-array payloads without throwing', () => {
  const validId = 'WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g';
  const hostile = sanitizeMemorialMetadata({
    name: { evil: true },
    image: 123,
    attributes: 'bad-not-an-array',
    description: { nested: true },
    breed: 42,
  });
  assert.equal(hostile.name, '');
  assert.equal(hostile.image, '');
  assert.deepEqual(hostile.attributes, []);
  assert.equal(hostile.description, '');
  assert.equal(hostile.breed, '42');

  const mixed = sanitizeMemorialMetadata({
    image: `ar://${validId}`,
    attributes: [null, 'str', { trait_type: 'Breed', value: 'Beagle' }, { trait_type: '', value: 'ignored' }],
  });
  assert.equal(mixed.image, `ar://${validId}`);
  assert.deepEqual(mixed.attributes, [{ trait_type: 'Breed', value: 'Beagle' }]);

  const externalImg = sanitizeMemorialMetadata({
    image: 'https://attacker.example/pixel.png',
  });
  assert.equal(externalImg.image, '');
});

test('fetchSafeArweaveJson rejects HTML/SVG Content-Type and aborts oversized (> 64 KB) streams', async () => {
  const validId = 'WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g';

  const htmlRes = await fetchSafeArweaveJson(validId, {
    fetchImpl: async () => new Response('<html><script>alert(1)</script></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  });
  assert.equal(htmlRes, null);

  const svgRes = await fetchSafeArweaveJson(validId, {
    fetchImpl: async () => new Response('<svg onload="alert(1)"/>', {
      status: 200,
      headers: { 'content-type': 'image/svg+xml' },
    }),
  });
  assert.equal(svgRes, null);

  // Oversized streaming payload (> 65536 bytes) without Content-Length header
  const bigChunk = new Uint8Array(40_000).fill(0x20);
  const bigStream = new ReadableStream({
    start(controller) {
      controller.enqueue(bigChunk);
      controller.enqueue(bigChunk);
      controller.close();
    },
  });
  const bigRes = await fetchSafeArweaveJson(validId, {
    maxBytes: 65_536,
    fetchImpl: async () => new Response(bigStream, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  });
  assert.equal(bigRes, null);

  // Valid compact JSON succeeds and sanitizes
  const okRes = await fetchSafeArweaveJson(validId, {
    fetchImpl: async () => new Response(JSON.stringify({ name: 'Buddy', image: `ar://${validId}`, description: 'Good boy' }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    }),
  });
  assert.equal(okRes.name, 'Buddy');
  assert.equal(okRes.image, `ar://${validId}`);
});

test('detectImageMimeFromBytes and preparePhotoSequentially reject SVG payloads including disguised .jpg extensions', async () => {
  clearSessionPhotoCache();
  const svgText = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  const svgBytes = new TextEncoder().encode(svgText);

  assert.equal(detectImageMimeFromBytes(svgBytes, { name: 'avatar.jpg', type: 'image/jpeg' }), '');
  assert.equal(detectImageMimeFromBytes(svgBytes, { name: 'avatar.svg', type: 'image/svg+xml' }), '');

  const disguisedFile = new File([svgBytes], 'pet_photo.jpg', {
    type: 'image/jpeg',
    lastModified: 1700000777000,
  });

  await assert.rejects(
    () => preparePhotoSequentially(disguisedFile, { wakeupDelayMs: 0 }),
    /SVG|Unsupported/i
  );
});

test('resolveSafeArweaveImageCandidates returns ordered trusted gateways and preserves SEC-001 validation', () => {
  const validId = 'WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g';
  const expected = [
    `https://turbo-gateway.com/${validId}`,
    `https://arweave.net/${validId}`,
    `https://g8way.io/${validId}`,
  ];

  assert.deepEqual(TRUSTED_ARWEAVE_GATEWAYS, [
    'https://turbo-gateway.com',
    'https://arweave.net',
    'https://g8way.io',
  ]);
  assert.deepEqual(resolveSafeArweaveImageCandidates(`ar://${validId}`), expected);
  assert.deepEqual(resolveSafeArweaveImageCandidates(validId), expected);
  assert.deepEqual(resolveSafeArweaveImageCandidates(`https://g8way.io/${validId}`), expected);
  assert.deepEqual(getArweaveGatewayUrls(`https://arweave.net/${validId}?foo=bar`), expected);

  for (const bad of [
    'https://evil.com/WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g',
    'https://g8way.io/short-id',
    'data:image/svg+xml,<svg/>',
    'javascript:alert(1)',
    'ar://too-short',
    12345,
    null,
  ]) {
    assert.deepEqual(resolveSafeArweaveImageCandidates(bad), []);
  }
});

test('fetchSafeArweaveJson falls back across trusted gateways on HTTP/network failure while still blocking 200 HTML/SVG', async () => {
  const validId = 'WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g';
  const attemptedUrls = [];

  const recovered = await fetchSafeArweaveJson(validId, {
    fetchImpl: async (url) => {
      attemptedUrls.push(url);
      if (url.startsWith('https://turbo-gateway.com/')) {
        return new Response('Bad Gateway', { status: 502 });
      }
      if (url.startsWith('https://arweave.net/')) {
        return new Response(
          JSON.stringify({ name: 'Udger', image: `ar://${validId}`, species: 'Dog' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      throw new Error('Unexpected 3rd gateway attempt');
    },
  });

  assert.deepEqual(attemptedUrls, [
    `https://turbo-gateway.com/${validId}`,
    `https://arweave.net/${validId}`,
  ]);
  assert.equal(recovered.name, 'Udger');
  assert.equal(recovered.image, `ar://${validId}`);

  // Network error on 1st + 2nd gateway falls back to 3rd gateway (g8way.io)
  const networkAttempted = [];
  const recoveredThird = await fetchSafeArweaveJson(validId, {
    fetchImpl: async (url) => {
      networkAttempted.push(url);
      if (url.startsWith('https://g8way.io/')) {
        return new Response(
          JSON.stringify({ name: 'Basia', image: `ar://${validId}` }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      throw new Error('ECONNRESET');
    },
  });
  assert.equal(networkAttempted.length, 3);
  assert.equal(recoveredThird.name, 'Basia');

  // 200 OK hostile HTML/SVG on first gateway must reject immediately without retrying fallbacks
  const hostileAttempts = [];
  const hostileRes = await fetchSafeArweaveJson(validId, {
    fetchImpl: async (url) => {
      hostileAttempts.push(url);
      return new Response('<html><script>alert(1)</script></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    },
  });
  assert.equal(hostileRes, null);
  assert.equal(hostileAttempts.length, 1);
});
