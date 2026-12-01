import { useState, useEffect, useCallback, useRef } from 'react';
import { usePublicClient } from 'wagmi';
import { CONTRACT_ABI } from '../config/contract';
import { ACTIVE_CHAIN, getContractAddress } from '../config/chains';
import {
  fetchSafeArweaveJson,
  isValidArweaveTxId,
  resolveSafeArweaveImageUrl,
} from './arweave';

const DEFAULT_PAGE_SIZE = 24;
const MULTICALL_CHUNK_SIZE = 60;
const ARWEAVE_FETCH_CONCURRENCY = 6;

async function readContractsBatched(publicClient, contracts) {
  if (!contracts || contracts.length === 0) return [];
  const results = [];
  for (let start = 0; start < contracts.length; start += MULTICALL_CHUNK_SIZE) {
    const slice = contracts.slice(start, start + MULTICALL_CHUNK_SIZE);
    try {
      const batchRes = await publicClient.multicall({
        allowFailure: true,
        contracts: slice,
      });
      results.push(...batchRes);
    } catch {
      const fallbackRes = await Promise.all(
        slice.map((contractCall) =>
          publicClient
            .readContract(contractCall)
            .then((result) => ({ status: 'success', result }))
            .catch(() => ({ status: 'failure', result: null })),
        ),
      );
      results.push(...fallbackRes);
    }
  }
  return results;
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runnerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: runnerCount }, async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        results[idx] = await worker(items[idx], idx);
      }
    }),
  );
  return results;
}

function parseRawMemorialStruct(raw) {
  if (!raw) return null;
  const owner = Array.isArray(raw) ? raw[0] : raw.owner || '';
  const arweaveUri = Array.isArray(raw)
    ? raw[1]
    : raw.arweave_uri || raw.arweaveUri || raw.arweaveTxId || '';
  const petName = Array.isArray(raw) ? raw[2] : raw.pet_name || raw.petName || '';
  const createdAt = Array.isArray(raw)
    ? Number(raw[3] || 0)
    : Number(raw.created_at || raw.createdAt || 0);
  const isPublic = Array.isArray(raw)
    ? Boolean(raw[4])
    : Boolean(raw.is_public ?? raw.isPublic);
  const isHiddenStruct = Array.isArray(raw)
    ? Boolean(raw[5])
    : Boolean(raw.is_hidden ?? raw.isHidden);
  const isBannedStruct = Array.isArray(raw)
    ? Boolean(raw[6])
    : Boolean(raw.is_banned ?? raw.isBanned);

  return {
    owner: String(owner || ''),
    arweaveUri: String(arweaveUri || ''),
    petName: String(petName || ''),
    createdAt,
    isPublic,
    isHiddenStruct,
    isBannedStruct,
  };
}

function extractMetadataSummary(metadata) {
  if (!metadata || typeof metadata !== 'object') {
    return {
      photoUrl: null,
      story: '',
      species: '',
      breed: '',
      category: '',
    };
  }
  const photoUrl = resolveSafeArweaveImageUrl(metadata.image) || null;
  const story =
    metadata.description || metadata.story || metadata.epitaph || metadata.bio || '';
  const attrs = Array.isArray(metadata.attributes) ? metadata.attributes : [];
  const findAttr = (trait) =>
    attrs.find(
      (a) => String(a?.trait_type || '').trim().toLowerCase() === trait.toLowerCase(),
    )?.value;
  const attrSpecies = findAttr('Species') || findAttr('Animal') || findAttr('Type');
  const attrBreed = findAttr('Breed');
  const rawSp = String(metadata.species || attrSpecies || '').trim();
  const species = /^(companion|other|unknown|none)$/i.test(rawSp) ? '' : rawSp;
  const breed = String(metadata.breed || attrBreed || '').trim();
  const category = String(metadata.category || species || '').trim().toLowerCase();

  return { photoUrl, story, species, breed, category };
}

export function useMemorials({
  pageSize = DEFAULT_PAGE_SIZE,
  publicOnly = true,
  ownerAddress = '',
  enabled = true,
} = {}) {
  const contractAddress = getContractAddress(ACTIVE_CHAIN.id);
  const publicClient = usePublicClient({ chainId: ACTIVE_CHAIN.id });

  const [memorials, setMemorials] = useState([]);
  const [isLoading, setIsLoading] = useState(Boolean(enabled));
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [error, setError] = useState(null);

  const nextCursorRef = useRef(0);
  const generationRef = useRef(0);

  const normalizedOwnerFilter = String(ownerAddress || '').trim().toLowerCase();

  const updateMemorial = useCallback((tokenId, patch) => {
    setMemorials((prev) =>
      prev.map((item) =>
        Number(item.tokenId) === Number(tokenId) ? { ...item, ...patch } : item,
      ),
    );
  }, []);

  const fetchBatchFromCursor = useCallback(
    async (startCursor) => {
      if (!publicClient || !contractAddress || startCursor <= 0) {
        return { items: [], nextCursor: 0 };
      }

      const collectedItems = [];
      let cursor = startCursor;
      const maxScanChunks = normalizedOwnerFilter ? 8 : 4;
      const scanChunkSize = normalizedOwnerFilter ? Math.max(pageSize, 48) : pageSize;

      for (let chunkIdx = 0; chunkIdx < maxScanChunks && cursor > 0; chunkIdx += 1) {
        const endId = Math.max(1, cursor - scanChunkSize + 1);
        const ids = [];
        for (let id = cursor; id >= endId; id -= 1) {
          ids.push(id);
        }
        cursor = endId - 1;

        // Pass 1: Read structs (and visibility in publicOnly mode) via multicall
        const pass1Contracts = [];
        for (const id of ids) {
          pass1Contracts.push({
            address: contractAddress,
            abi: CONTRACT_ABI,
            functionName: 'memorials',
            args: [BigInt(id)],
          });
          if (publicOnly && !normalizedOwnerFilter) {
            pass1Contracts.push({
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'is_memorial_visible',
              args: [BigInt(id)],
            });
          }
        }

        const pass1Res = await readContractsBatched(publicClient, pass1Contracts);
        const candidates = [];

        for (let i = 0; i < ids.length; i += 1) {
          const id = ids[i];
          const structEntry =
            publicOnly && !normalizedOwnerFilter ? pass1Res[i * 2] : pass1Res[i];
          const visEntry =
            publicOnly && !normalizedOwnerFilter ? pass1Res[i * 2 + 1] : null;

          if (structEntry?.status !== 'success' || !structEntry.result) continue;
          const parsed = parseRawMemorialStruct(structEntry.result);
          if (!parsed) continue;

          if (normalizedOwnerFilter && parsed.owner.toLowerCase() !== normalizedOwnerFilter) {
            continue;
          }

          const fallbackVisible =
            parsed.isPublic && !parsed.isHiddenStruct && !parsed.isBannedStruct;
          const isVisible =
            visEntry?.status === 'success' ? Boolean(visEntry.result) : fallbackVisible;

          if (publicOnly && !normalizedOwnerFilter && !isVisible) {
            continue;
          }

          candidates.push({
            id,
            ...parsed,
            isVisible,
          });
        }

        if (candidates.length === 0) {
          continue;
        }

        // Pass 2: Read remaining moderation & candle fields only for matching candidates
        const pass2Contracts = [];
        for (const c of candidates) {
          if (normalizedOwnerFilter) {
            pass2Contracts.push({
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'is_memorial_visible',
              args: [BigInt(c.id)],
            });
          }
          pass2Contracts.push(
            {
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'is_memorial_hidden',
              args: [BigInt(c.id)],
            },
            {
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'is_memorial_flagged',
              args: [BigInt(c.id)],
            },
            {
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'candle_expires_at',
              args: [BigInt(c.id)],
            },
            {
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'total_candles_lit',
              args: [BigInt(c.id)],
            },
            {
              address: contractAddress,
              abi: CONTRACT_ABI,
              functionName: 'report_weight',
              args: [BigInt(c.id)],
            },
          );
        }

        const pass2Res = await readContractsBatched(publicClient, pass2Contracts);
        const stride = normalizedOwnerFilter ? 6 : 5;

        const enrichedCandidates = candidates.map((c, idx) => {
          const offset = idx * stride;
          let ptr = offset;
          let isVisible = c.isVisible;
          if (normalizedOwnerFilter) {
            const visRes = pass2Res[ptr];
            ptr += 1;
            if (visRes?.status === 'success') {
              isVisible = Boolean(visRes.result);
            }
          }
          const hiddenRes = pass2Res[ptr];
          const flaggedRes = pass2Res[ptr + 1];
          const expiryRes = pass2Res[ptr + 2];
          const totalCandlesRes = pass2Res[ptr + 3];
          const reportWeightRes = pass2Res[ptr + 4];

          const isHidden =
            hiddenRes?.status === 'success'
              ? Boolean(hiddenRes.result)
              : c.isHiddenStruct || c.isBannedStruct;
          const isFlagged =
            flaggedRes?.status === 'success' ? Boolean(flaggedRes.result) : false;
          const candleExpiresAt =
            expiryRes?.status === 'success' ? Number(expiryRes.result || 0) : 0;
          const totalCandlesLit =
            totalCandlesRes?.status === 'success' ? Number(totalCandlesRes.result || 0) : 0;
          const reportWeight =
            reportWeightRes?.status === 'success' ? Number(reportWeightRes.result || 0) : 0;

          return {
            ...c,
            isVisible,
            isHidden,
            isFlagged,
            candleExpiresAt,
            totalCandlesLit,
            reportWeight,
          };
        });

        // Pass 3: Bounded-concurrency Arweave metadata fetch ONLY for valid, unbanned, visible (when publicOnly) items
        const finalItems = await mapWithConcurrency(
          enrichedCandidates,
          ARWEAVE_FETCH_CONCURRENCY,
          async (c) => {
            const shouldSkipFetch =
              c.isBannedStruct ||
              (publicOnly && !c.isVisible) ||
              !isValidArweaveTxId(c.arweaveUri);

            let metadata = null;
            if (!shouldSkipFetch) {
              metadata = await fetchSafeArweaveJson(c.arweaveUri, {
                maxBytes: 65_536,
                timeoutMs: 5000,
              });
            }

            const { photoUrl, story, species, breed, category } =
              extractMetadataSummary(metadata);
            const fallbackStory = metadata ? '' : 'Metadata temporarily unavailable';
            const isMetadataLoaded = shouldSkipFetch ? true : Boolean(metadata);

            return {
              id: c.id,
              tokenId: c.id,
              owner: c.owner,
              arweave_uri: c.arweaveUri,
              arweaveUri: c.arweaveUri,
              pet_name: c.petName,
              petName: c.petName,
              photo_url: photoUrl,
              photoUrl,
              image: photoUrl,
              story: story || fallbackStory,
              description: story || fallbackStory,
              metadata,
              category,
              species,
              breed,
              isMetadataLoaded,
              isMetadataLoading: false,
              isMetaLoading: false,
              isLoadingMetadata: false,
              created_at: c.createdAt,
              createdAt: c.createdAt,
              is_public: c.isPublic,
              isPublic: c.isPublic,
              is_hidden: c.isHiddenStruct,
              is_banned: c.isBannedStruct,
              isBanned: c.isBannedStruct,
              isHidden: c.isHidden,
              isVisible: c.isVisible,
              isFlagged: c.isFlagged,
              candle_expires_at: c.candleExpiresAt,
              candleExpiresAt: c.candleExpiresAt,
              total_candles_lit: c.totalCandlesLit,
              totalCandlesLit: c.totalCandlesLit,
              totalCandles: c.totalCandlesLit,
              candleCount: c.totalCandlesLit,
              report_weight: c.reportWeight,
              reportWeight: c.reportWeight,
            };
          },
        );

        collectedItems.push(...finalItems);
        if (collectedItems.length >= pageSize) {
          break;
        }
      }

      return { items: collectedItems, nextCursor: cursor };
    },
    [publicClient, contractAddress, pageSize, publicOnly, normalizedOwnerFilter],
  );

  const fetchMemorials = useCallback(async () => {
    if (!enabled) {
      nextCursorRef.current = 0;
      setMemorials([]);
      setHasMore(false);
      setTotalCount(0);
      setIsLoading(false);
      return;
    }
    if (!publicClient || !contractAddress) {
      setIsLoading(false);
      return;
    }

    const gen = ++generationRef.current;
    setMemorials((prev) => {
      if (!prev || prev.length === 0) setIsLoading(true);
      return prev;
    });
    setError(null);

    try {
      const countBigInt = await publicClient.readContract({
        address: contractAddress,
        abi: CONTRACT_ABI,
        functionName: 'memorial_count',
      });
      if (gen !== generationRef.current) return;

      const count = Number(countBigInt || 0);
      setTotalCount(count);
      if (count <= 0) {
        nextCursorRef.current = 0;
        setHasMore(false);
        setMemorials([]);
        return;
      }

      const { items, nextCursor } = await fetchBatchFromCursor(count);
      if (gen !== generationRef.current) return;

      nextCursorRef.current = nextCursor;
      setHasMore(nextCursor > 0);
      setMemorials(items);
    } catch (err) {
      if (gen !== generationRef.current) return;
      console.error('Error fetching memorials:', err);
      setError(err);
      setMemorials([]);
      setHasMore(false);
    } finally {
      if (gen === generationRef.current) {
        setIsLoading(false);
      }
    }
  }, [enabled, publicClient, contractAddress, fetchBatchFromCursor]);

  const loadMore = useCallback(async () => {
    if (!enabled || isLoading || isLoadingMore || !hasMore || nextCursorRef.current <= 0) {
      return;
    }
    const gen = generationRef.current;
    setIsLoadingMore(true);
    try {
      const { items, nextCursor } = await fetchBatchFromCursor(nextCursorRef.current);
      if (gen !== generationRef.current) return;

      nextCursorRef.current = nextCursor;
      setHasMore(nextCursor > 0);
      if (items.length > 0) {
        setMemorials((prev) => {
          const seen = new Set(prev.map((m) => Number(m.tokenId)));
          const uniqueNew = items.filter((m) => !seen.has(Number(m.tokenId)));
          return [...prev, ...uniqueNew];
        });
      }
    } catch (err) {
      console.error('Error loading older memorials:', err);
    } finally {
      if (gen === generationRef.current) {
        setIsLoadingMore(false);
      }
    }
  }, [enabled, isLoading, isLoadingMore, hasMore, fetchBatchFromCursor]);

  useEffect(() => {
    fetchMemorials();
  }, [fetchMemorials]);

  return {
    memorials,
    isLoading,
    isLoadingMore,
    hasMore,
    totalCount,
    loadMore,
    error,
    refetch: fetchMemorials,
    updateMemorial,
  };
}
