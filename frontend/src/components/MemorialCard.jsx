import { useState, useEffect, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useReadContract, useWriteContract, useChainId, usePublicClient, useSwitchChain } from 'wagmi';
import {
  fetchSafeArweaveJson,
  isValidArweaveTxId,
  resolveSafeArweaveImageCandidates,
  sanitizeMemorialMetadata,
} from '../utils/arweave';
import { CONTRACT_ABI } from '../config/contract';
import { ACTIVE_CHAIN, ACTIVE_NETWORK_NAME, getContractAddress } from '../config/chains';
import { useNow } from '../hooks/useNow';
import { useActiveWallet } from '../hooks/useActiveWallet';
import { formatTxError } from '../utils/txErrors';
import {
  getActiveWalletChainId,
  setTxInProgress,
  resolveActivePrivyWallet,
  sendContractWithPrivyFallback,
} from '../utils/mobileWallet';
import CandleAltar from './CandleAltar';
import LightCandleModal from './LightCandleModal';
import MemorialFallbackPortrait from './MemorialFallbackPortrait';
import ReportModal from './ReportModal';

export default function MemorialCard({
  tokenId,
  petName,
  arweaveUri,
  arweaveTxId,
  createdAt,
  isPublic: isPublicRaw,
  isFlagged,
  isHidden,
  isBanned,
  isOwner,
  isTogglingVisibility,
  onToggleVisibility,
  refetch,
  onUpdate,
  refetchCandles,
  species: propSpecies,
  category: propCategory,
  breed: propBreed,
  metadata: propMetadata,
  isMetadataLoaded: propIsMetadataLoaded,
  memorial,
  contractOwner: propContractOwner,
  reportWeight: propReportWeight,
  candleExpiresAt: propCandleExpiresAt,
  totalCandlesLit: propTotalCandlesLit,
  now: propNow,
}) {
  // Shared clock (unix seconds) supplied by the page so all cards tick together on one timer.
  // Only when no parent provides it does the card run its own clock.
  const ownNow = useNow(15000, propNow === undefined);

  // Strict boolean normalization — guards against 0n, undefined, null from contract/props
  const isPublic = Boolean(isPublicRaw);

  const txId = arweaveUri || arweaveTxId || '';
  const resolvedPropMetadata = propMetadata !== undefined ? propMetadata : memorial?.metadata;
  const isPropMetaLoaded = Boolean(propIsMetadataLoaded ?? memorial?.isMetadataLoaded);

  const sanitizedPropMetadata = useMemo(() => {
    if (!isPropMetaLoaded) return undefined;
    return resolvedPropMetadata ? sanitizeMemorialMetadata(resolvedPropMetadata) : null;
  }, [isPropMetaLoaded, resolvedPropMetadata]);

  const [fetchedMetadata, setFetchedMetadata] = useState(null);
  const [isFetchingMeta, setIsFetchingMeta] = useState(
    Boolean(txId) && !isPropMetaLoaded && !isBanned && !isHidden && isValidArweaveTxId(txId),
  );
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showCandleModal, setShowCandleModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [localExtraCandles, setLocalExtraCandles] = useState(0);
  const [localOptimisticExpiry, setLocalOptimisticExpiry] = useState(null);
  const [isMining, setIsMining] = useState(false);
  const menuRef = useRef(null);

  const chainId = useChainId();
  const contractAddress = getContractAddress(ACTIVE_CHAIN.id);
  const publicClient = usePublicClient({ chainId: ACTIVE_CHAIN.id });
  const { switchChainAsync } = useSwitchChain();

  const { wallets, activeAddress, connector, chain, accountChainId } = useActiveWallet();

  // Read contract owner (Admin) only when not supplied by parent page
  const { data: fetchedContractOwner } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'owner',
    chainId: ACTIVE_CHAIN.id,
    query: {
      enabled: propContractOwner === undefined,
    },
  });
  const contractOwner = propContractOwner ?? fetchedContractOwner;

  const isAdmin = !!activeAddress && !!contractOwner && contractOwner.toLowerCase() === activeAddress.toLowerCase();

  // Read report weight only when not supplied by parent page
  const { data: reportWeightRaw, refetch: refetchReportCount } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'report_weight',
    args: [BigInt(tokenId)],
    chainId: ACTIVE_CHAIN.id,
    query: {
      enabled: propReportWeight === undefined,
    },
  });

  const reportWeight = Number(propReportWeight ?? reportWeightRaw ?? 0);
  const hasReports = reportWeight > 0 || Boolean(isFlagged) || Boolean(isBanned);
  const isBannedEffective = Boolean(isBanned) || Boolean(isHidden);

  const { writeContractAsync, isPending: isAdminPending } = useWriteContract();

  const executeAdminAction = async (e, functionName, actionLabel) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isMining || isAdminPending) return;
    if (!activeAddress) {
      alert('Please connect your wallet first.');
      return;
    }

    const activeWallet = resolveActivePrivyWallet(wallets, activeAddress);
    if (!connector && !activeWallet) {
      console.error('Wallet connector is missing or Privy was blocked.');
      alert('Wallet connection failed. Please disable your adblocker or reconnect your wallet.');
      return;
    }

    setIsMining(true);
    setTxInProgress(true);
    try {
      const currentWalletChainId = await getActiveWalletChainId({
        chain,
        accountChainId,
        wallet: activeWallet,
        connector,
        fallbackChainId: chainId,
      });

      if (currentWalletChainId !== null && currentWalletChainId !== ACTIVE_CHAIN.id) {
        try {
          if (activeWallet?.walletClientType === 'privy' || !connector) {
            if (!activeWallet?.switchChain) {
              throw new Error(`Please switch your wallet network to ${ACTIVE_NETWORK_NAME}.`);
            }
            await activeWallet.switchChain(ACTIVE_CHAIN.id);
          } else if (switchChainAsync && connector) {
            await switchChainAsync({ chainId: ACTIVE_CHAIN.id });
          } else if (activeWallet?.switchChain) {
            await activeWallet.switchChain(ACTIVE_CHAIN.id);
          } else {
            throw new Error(`Please switch your wallet network to ${ACTIVE_NETWORK_NAME}.`);
          }
        } catch (switchErr) {
          console.error(`[Admin] Failed to switch network for ${actionLabel}:`, switchErr);
          alert(formatTxError(switchErr, `Please switch to ${ACTIVE_NETWORK_NAME} in your wallet.`));
          return;
        }
      }

      const gasConfig = {};
      try {
        const feeData = await publicClient?.estimateFeesPerGas();
        if (feeData?.maxFeePerGas) {
          gasConfig.maxFeePerGas = (feeData.maxFeePerGas * 130n) / 100n;
        }
        if (feeData?.maxPriorityFeePerGas) {
          gasConfig.maxPriorityFeePerGas = (feeData.maxPriorityFeePerGas * 130n) / 100n;
        }
      } catch {
        // Let wallet estimate fees if RPC fee estimation fails
      }

      const tx = await sendContractWithPrivyFallback({
        writeContractAsync,
        connector,
        wallets,
        activeAddress,
        txParams: {
          address: contractAddress,
          abi: CONTRACT_ABI,
          functionName,
          args: [BigInt(tokenId)],
          chainId: ACTIVE_CHAIN.id,
          ...gasConfig,
        },
      });
      console.log(`[Admin] ${actionLabel} tx submitted:`, tx);

      if (publicClient && tx) {
        await publicClient.waitForTransactionReceipt({ hash: tx });
        console.log(`[Admin] ${actionLabel} tx mined!`);
      }

      if (refetchReportCount) await refetchReportCount();
      if (typeof refetch === 'function') await refetch();
      if (typeof onUpdate === 'function') await onUpdate();
    } catch (err) {
      console.error(`[Admin] ${actionLabel} failed:`, err);
      const reason = formatTxError(err, `${actionLabel} failed`);
      alert(`[Admin ${actionLabel} Error]\n${reason}`);
    } finally {
      setTxInProgress(false);
      setIsMining(false);
    }
  };

  const handleAdminDismiss = (e) => executeAdminAction(e, 'dismiss_reports', 'Dismiss');
  const handleAdminBan = (e) => executeAdminAction(e, 'force_ban', 'Force Ban');
  const handleAdminUnban = (e) => executeAdminAction(e, 'unban_memorial', 'Unban');

  // Read candle expiry from contract (skipped if provided via props)
  const { data: candleExpiryRaw, refetch: refetchCandleExpiry } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'candle_expires_at',
    args: [BigInt(tokenId)],
    chainId: ACTIVE_CHAIN.id,
    query: {
      enabled: propCandleExpiresAt === undefined,
    },
  });

  // Read total candles lit from contract (skipped if provided via props)
  const { data: totalCandlesRaw, refetch: refetchTotalCandles } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'total_candles_lit',
    args: [BigInt(tokenId)],
    chainId: ACTIVE_CHAIN.id,
    query: {
      enabled: propTotalCandlesLit === undefined,
    },
  });

  const now = propNow ?? ownNow;
  const onchainExpiresAt = Number(
    propCandleExpiresAt ??
    candleExpiryRaw ??
    memorial?.candle_expires_at ??
    memorial?.candleExpiresAt ??
    0
  );
  const onchainTotalCandles = Number(
    propTotalCandlesLit ??
    totalCandlesRaw ??
    memorial?.total_candles_lit ??
    memorial?.totalCandles ??
    memorial?.candleCount ??
    0
  );

  const lastOnchainTotalRef = useRef(onchainTotalCandles);
  useEffect(() => {
    setLocalExtraCandles(0);
    setLocalOptimisticExpiry(null);
    lastOnchainTotalRef.current = 0;
  }, [tokenId]);

  useEffect(() => {
    if (onchainTotalCandles > lastOnchainTotalRef.current) {
      setLocalExtraCandles(0);
      setLocalOptimisticExpiry(null);
      lastOnchainTotalRef.current = onchainTotalCandles;
    }
  }, [onchainTotalCandles]);

  const candleExpiresAt = localOptimisticExpiry !== null
    ? Math.max(onchainExpiresAt, localOptimisticExpiry)
    : onchainExpiresAt;
  const totalCandlesLit = onchainTotalCandles + localExtraCandles;
  const isBurning = candleExpiresAt > now;

  const handleCandleLit = (payload = 1) => {
    const currentNow = Math.floor(Date.now() / 1000);
    const tierDurations = { 1: 3600, 2: 18000, 3: 43200, 4: 86400 };
    let duration = 3600;
    if (payload && typeof payload === 'object') {
      duration = payload.type === 'tier' && tierDurations[payload.tier]
        ? tierDurations[payload.tier]
        : Math.max(3600, Number(payload.seconds) || 3600);
    } else if (typeof payload === 'number') {
      duration = tierDurations[payload] ?? (payload >= 3600 ? payload : 3600);
    }

    const baseStart = (localOptimisticExpiry && localOptimisticExpiry > currentNow)
      ? localOptimisticExpiry
      : (onchainExpiresAt > currentNow ? onchainExpiresAt : currentNow);
    const nextExpiry = baseStart + duration;

    setLocalExtraCandles((prev) => prev + 1);
    setLocalOptimisticExpiry(nextExpiry);

    refetchCandleExpiry();
    refetchTotalCandles();
    if (typeof refetchCandles === 'function') refetchCandles();
    if (typeof onUpdate === 'function') onUpdate();
  };

  // Close dropdown on click outside
  useEffect(() => {
    if (!isMenuOpen) return;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [isMenuOpen]);

  // Reuse already-loaded metadata from useMemorials; only fetch safely in standalone mode
  useEffect(() => {
    if (isPropMetaLoaded) {
      setIsFetchingMeta(false);
      return undefined;
    }

    setFetchedMetadata(null);
    if (!txId || isBannedEffective || !isValidArweaveTxId(txId)) {
      setIsFetchingMeta(false);
      return undefined;
    }

    let isCancelled = false;
    setIsFetchingMeta(true);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

    fetchSafeArweaveJson(txId, {
      maxBytes: 65_536,
      timeoutMs: 5000,
      ...(controller ? { signal: controller.signal } : {}),
    })
      .then((json) => {
        if (!isCancelled && json) {
          setFetchedMetadata(json);
        }
      })
      .catch((err) => {
        console.warn(`[MemorialCard] Metadata fetch error for #${tokenId}:`, err);
      })
      .finally(() => {
        if (!isCancelled) {
          setIsFetchingMeta(false);
        }
      });

    return () => {
      isCancelled = true;
      if (controller) controller.abort();
    };
  }, [txId, tokenId, isBannedEffective, isPropMetaLoaded]);

  const metadata = sanitizedPropMetadata !== undefined ? sanitizedPropMetadata : fetchedMetadata;
  const isMetaLoading = isPropMetaLoaded ? false : isFetchingMeta;

  // --- Image ---
  const rawImageField =
    typeof metadata?.image === 'string'
      ? metadata.image.trim()
      : typeof memorial?.photoUrl === 'string'
        ? memorial.photoUrl.trim()
        : '';
  const imageCandidates = useMemo(
    () => (isBannedEffective ? [] : resolveSafeArweaveImageCandidates(rawImageField)),
    [rawImageField, isBannedEffective],
  );

  const imgRef = useRef(null);
  const imageIdentityKey = `${tokenId}::${txId}::${rawImageField}::${isBannedEffective ? '1' : '0'}`;
  const [prevImageIdentityKey, setPrevImageIdentityKey] = useState(imageIdentityKey);
  const [gatewayIdx, setGatewayIdx] = useState(0);
  const [allGatewaysFailed, setAllGatewaysFailed] = useState(false);
  const [isImageLoaded, setIsImageLoaded] = useState(false);

  // Synchronously reset gateway/error/loaded state whenever metadata?.image, arweaveUri, or tokenId changes
  if (prevImageIdentityKey !== imageIdentityKey) {
    setPrevImageIdentityKey(imageIdentityKey);
    setGatewayIdx(0);
    setAllGatewaysFailed(false);
    setIsImageLoaded(false);
  }

  const hasValidImageCandidates = imageCandidates.length > 0;
  const showFallbackPortrait = !isMetaLoading && (!hasValidImageCandidates || allGatewaysFailed);
  const displayImageUrl =
    isMetaLoading || showFallbackPortrait
      ? ''
      : imageCandidates[gatewayIdx] || imageCandidates[0] || '';

  // Ensure browser-cached photos never stay hidden behind opacity-0 / pulse skeleton
  useEffect(() => {
    if (!displayImageUrl) return;
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setIsImageLoaded(true);
    }
  }, [displayImageUrl, imageIdentityKey]);

  const handleImageError = () => {
    if (gatewayIdx + 1 < imageCandidates.length) {
      setIsImageLoaded(false);
      setGatewayIdx((idx) => idx + 1);
      return;
    }
    setAllGatewaysFailed(true);
    setIsImageLoaded(true);
  };

  // --- Dates ---
  const attrs       = Array.isArray(metadata?.attributes) ? metadata.attributes : [];
  const findAttr    = (trait) =>
    attrs.find((a) => String(a?.trait_type || '').trim().toLowerCase() === trait.toLowerCase())?.value;
  const birthYear   = metadata?.birth_year   || findAttr('Birth Year');
  const passingYear = metadata?.passing_year || findAttr('Passing Year');

  const safeCreatedAt = Number(createdAt || 0);
  const displayDate = (birthYear && passingYear)
    ? `${birthYear} – ${passingYear}`
    : (safeCreatedAt > 0
        ? new Date(safeCreatedAt * 1000).toLocaleDateString('en-US', {
            year: 'numeric', month: 'long', day: 'numeric',
          })
        : '');

  // --- Badges ---
  const rawSpecies =
    metadata?.species ||
    findAttr('Species') ||
    findAttr('Animal') ||
    propSpecies ||
    propCategory ||
    memorial?.metadata?.species ||
    memorial?.species ||
    '';
  const cleanSpecies = /^(companion|other|unknown|none)$/i.test(String(rawSpecies).trim())
    ? ''
    : String(rawSpecies).trim();
  const breed = String(
    metadata?.breed || findAttr('Breed') || propBreed || memorial?.breed || ''
  ).trim();

  return (
    <>
      <div className="bg-surface rounded-[16px] border border-outline-variant/20 overflow-hidden group hover:shadow-sm transition-shadow duration-300 flex flex-col h-full">
        {/* Photo Link */}
        <Link to={`/memorial/${tokenId}`} className="no-underline block shrink-0">
          <div className="relative h-64 shrink-0 overflow-hidden bg-[#efeeeb]">
            {(isMetaLoading || (!isImageLoaded && !showFallbackPortrait)) && (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[#efeeeb] animate-pulse"
              />
            )}
            {showFallbackPortrait ? (
              <MemorialFallbackPortrait
                label={`Memorial portrait placeholder for ${petName || `Memorial #${tokenId}`}`}
              />
            ) : (
              !isMetaLoading &&
              displayImageUrl && (
                <img
                  key={displayImageUrl}
                  ref={imgRef}
                  src={displayImageUrl}
                  alt={`Memorial for ${petName}`}
                  decoding="async"
                  className={`w-full h-full object-cover transition-[transform,opacity] duration-500 group-hover:scale-105 ${
                    isImageLoaded ? 'opacity-100' : 'opacity-0'
                  }`}
                  onLoad={() => setIsImageLoaded(true)}
                  onError={handleImageError}
                />
              )
            )}

            {/* Top-Left Status Badge */}
            <div className="absolute top-3 left-3 z-10 flex flex-col gap-2">
              {isBannedEffective ? (
                <div className="px-3 py-1 bg-red-600 text-white text-xs font-bold rounded-full shadow-md flex items-center gap-1 uppercase tracking-wider">
                  <span className="material-symbols-outlined text-xs">gavel</span>
                  <span>Banned by Admin</span>
                </div>
              ) : hasReports ? (
                <div className="px-3 py-1 bg-amber-600/95 backdrop-blur-md text-white text-xs font-bold rounded-full shadow-md flex items-center gap-1 uppercase tracking-wider">
                  <span className="material-symbols-outlined text-xs">warning</span>
                  <span>Under Review</span>
                </div>
              ) : null}
            </div>
          </div>
        </Link>

        {/* Card Body */}
        <div className="p-6 flex flex-col flex-grow">
          <div className="flex justify-between items-start gap-2.5 mb-4">
            <Link
              to={`/memorial/${tokenId}`}
              className="no-underline flex-1 min-w-0 pr-1 hover:opacity-90 transition-opacity"
            >
              <h3 className="font-headline-sm text-headline-sm text-on-surface">
                {petName || `Memorial #${tokenId}`}
              </h3>
              {displayDate && (
                <p className="font-body-sm text-body-sm text-on-surface-variant mt-1">{displayDate}</p>
              )}
              {/* Dynamic species / breed badges (only shown when species or breed is actually set) */}
              {(cleanSpecies || breed) && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {cleanSpecies && (
                    <span className="px-3 py-1 rounded-full bg-secondary-container text-on-secondary-container font-label-md text-label-md text-[10px] tracking-wider uppercase">
                      {cleanSpecies.toUpperCase()}
                    </span>
                  )}
                  {breed && (
                    <span className="px-3 py-1 rounded-full bg-secondary-container text-on-secondary-container font-label-md text-label-md text-[10px] tracking-wider uppercase">
                      {breed}
                    </span>
                  )}
                </div>
              )}
            </Link>

            {/* Compact Owner Visibility Pill (outside <Link>) */}
            {isOwner && onToggleVisibility ? (
              isBannedEffective ? (
                <span
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] rounded-full text-[11px] font-semibold bg-[#f6eee8] text-[#8a5232] border border-[#e2cab8]"
                  title="Visibility locked due to admin ban"
                >
                  <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="4" y="11" width="16" height="10" rx="2" ry="2" />
                    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                  </svg>
                  <span>Locked</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleVisibility();
                  }}
                  disabled={isTogglingVisibility}
                  aria-label={
                    isTogglingVisibility
                      ? 'Updating memorial visibility'
                      : isPublic
                        ? 'Public in gallery — tap to hide'
                        : 'Hidden from gallery — tap to publish'
                  }
                  title={
                    isTogglingVisibility
                      ? 'Updating visibility...'
                      : isPublic
                        ? 'Public — Click to Hide'
                        : 'Hidden from Gallery — Click to Publish'
                  }
                  className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] rounded-full text-[11px] font-medium border transition-colors touch-manipulation ${
                    isTogglingVisibility
                      ? 'bg-amber-100 text-amber-900 border-amber-300 opacity-80 cursor-wait'
                      : isPublic
                        ? 'bg-[#eef4ef] border-[#c8dccb] text-[#3b6344] hover:bg-[#e1ede3] hover:border-[#b5d0b9] cursor-pointer'
                        : 'bg-[#f6eee8] border-[#e2cab8] text-[#8a5232] hover:bg-[#ede0d6] hover:border-[#d4b59e] cursor-pointer'
                  }`}
                >
                  {isTogglingVisibility ? (
                    <>
                      <svg className="animate-spin h-3 w-3 text-current shrink-0" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      <span>Updating...</span>
                    </>
                  ) : isPublic ? (
                    <>
                      <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M3.6 9h16.8" />
                        <path d="M3.6 15h16.8" />
                        <path d="M11.5 3a17 17 0 0 0 0 18" />
                        <path d="M12.5 3a17 17 0 0 1 0 18" />
                      </svg>
                      <span>Public</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="4" y="11" width="16" height="10" rx="2" ry="2" />
                        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                      </svg>
                      <span>Private</span>
                    </>
                  )}
                </button>
              )
            ) : isPublic === false ? (
              <span
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#f6eee8] text-[#8a5232] border border-[#e2cab8]"
                title="Private Memorial (Hidden from Public Gallery)"
              >
                <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" ry="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                <span>Private</span>
              </span>
            ) : null}
          </div>

          {/* Primary Candle Tribute Box & CTA */}
          <div className="mt-auto pt-4 border-t border-outline-variant/15 flex flex-col">
            <div
              className={`w-full rounded-2xl p-3.5 flex flex-col items-center justify-center transition-all duration-300 ${
                isBurning && totalCandlesLit > 0
                  ? 'border border-amber-400/35'
                  : 'border border-outline-variant/25 bg-[#F5efe6]/55'
              }`}
              style={
                isBurning && totalCandlesLit > 0
                  ? {
                      background: 'radial-gradient(circle at 50% 35%, rgba(251,191,36,0.16) 0%, rgba(250,247,242,0.75) 75%)',
                      boxShadow: '0 0 16px rgba(245,158,11,0.12), inset 0 0 10px rgba(245,158,11,0.05)',
                    }
                  : undefined
              }
            >
              <CandleAltar
                totalCandles={totalCandlesLit}
                expiryTimestamp={isBurning ? candleExpiresAt : 0}
                isBurning={isBurning}
              />

              {isBannedEffective ? (
                <div className="mt-2.5 w-full text-center py-2 px-3 bg-red-50 text-red-700 text-xs font-semibold rounded-xl border border-red-200">
                  Candle lighting disabled (banned)
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowCandleModal(true);
                  }}
                  className="w-full min-h-[44px] mt-2.5 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#b56b4d] to-[#8a4f36] hover:from-[#a45c3f] hover:to-[#723f2b] text-white font-bold text-xs sm:text-[13px] uppercase tracking-wider shadow-[0_4px_14px_rgba(138,79,54,0.28)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                >
                  <span className="material-symbols-outlined text-[16px] leading-none" style={{ fontVariationSettings: "'FILL' 1" }}>
                    local_fire_department
                  </span>
                  <span>{isBurning ? 'Keep the Flame Alive' : 'Light a Candle'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Admin Controls Panel */}
        {isAdmin && hasReports && (
          <div className="p-4 bg-red-50 border-t border-red-200 flex flex-col gap-2 z-20">
            <div className="text-xs text-red-800 font-bold w-full text-center tracking-wider uppercase">
              🛡️ ADMIN CONTROLS
            </div>
            <div className="flex gap-2 w-full">
              <button 
                type="button"
                onClick={handleAdminDismiss}
                disabled={isAdminPending || isMining || isBanned}
                title={isBanned ? 'Cannot dismiss banned memorial; unban first' : 'Dismiss reports'}
                className="flex-1 bg-white text-green-700 border border-green-300 py-1.5 rounded-lg text-xs font-bold hover:bg-green-50 transition-colors disabled:opacity-50 shadow-sm"
              >
                {isAdminPending ? 'Confirming...' : isMining ? 'Mining...' : '✅ DISMISS'}
              </button>
              {isBanned ? (
                <button 
                  type="button"
                  onClick={handleAdminUnban}
                  disabled={isAdminPending || isMining}
                  className="flex-1 bg-emerald-600 text-white py-1.5 rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors disabled:opacity-50 shadow-sm"
                >
                  {isAdminPending ? 'Confirming...' : isMining ? 'Mining...' : '🔓 UNBAN'}
                </button>
              ) : (
                <button 
                  type="button"
                  onClick={handleAdminBan}
                  disabled={isAdminPending || isMining}
                  className="flex-1 bg-red-600 text-white py-1.5 rounded-lg text-xs font-bold hover:bg-red-700 transition-colors disabled:opacity-50 shadow-sm"
                >
                  {isAdminPending ? 'Confirming...' : isMining ? 'Mining...' : '🚨 FORCE BAN'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Mounted only while open so Gallery cards don't each fire the modal's RPC reads */}
      {showCandleModal && (
        <LightCandleModal
          isOpen={showCandleModal}
          onClose={() => setShowCandleModal(false)}
          memorialId={tokenId}
          petName={petName}
          onSuccess={handleCandleLit}
          currentExpiry={candleExpiresAt}
        />
      )}
      {showReportModal && (
        <ReportModal
          isOpen={showReportModal}
          onClose={() => setShowReportModal(false)}
          memorialId={tokenId}
          petName={petName}
        />
      )}
    </>
  );
}
