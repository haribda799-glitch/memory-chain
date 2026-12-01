import { useEffect, useState, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  useReadContract,
  useWriteContract,
  useEstimateFeesPerGas,
  useChainId,
  usePublicClient,
  useSwitchChain,
} from 'wagmi';
import MemorialCard from './MemorialCard';
import { CardErrorBoundary } from './ErrorBoundary';
import { useMemorials } from '../utils/useMemorials';
import { CONTRACT_ABI } from '../config/contract';
import { getContractAddress, ACTIVE_CHAIN, ACTIVE_NETWORK_NAME } from '../config/chains';
import { useNow } from '../hooks/useNow';
import { useActiveWallet, clearManualDisconnectFlag } from '../hooks/useActiveWallet';
import { formatTxError } from '../utils/txErrors';
import {
  isMobileWithoutEthereum,
  getMetaMaskDappDeepLink,
  getActiveWalletChainId,
  setTxInProgress,
  resolveActivePrivyWallet,
  sendContractWithPrivyFallback,
} from '../utils/mobileWallet';

function SkeletonCard() {
  return (
    <div className="bg-surface rounded-[16px] border border-outline-variant/20 overflow-hidden flex flex-col h-full animate-pulse shadow-sm">
      <div className="relative h-64 bg-stone-200/70" />
      <div className="p-6 space-y-4 flex flex-col flex-grow">
        <div className="flex items-start justify-between gap-2.5">
          <div className="space-y-2 flex-1">
            <div className="h-6 bg-stone-200/80 rounded-md w-3/4" />
            <div className="h-4 bg-stone-200/60 rounded-md w-1/2" />
          </div>
          <div className="h-8 bg-stone-200/70 rounded-full w-20 shrink-0" />
        </div>
        <div className="flex gap-2 pt-1">
          <div className="h-5 bg-stone-200/60 rounded-full w-20" />
          <div className="h-5 bg-stone-200/60 rounded-full w-16" />
        </div>
        <div className="mt-auto pt-4 border-t border-stone-100">
          <div className="rounded-2xl p-3.5 border border-stone-200/60 bg-stone-100/50 space-y-3">
            <div className="h-4 bg-stone-200/70 rounded w-3/4 mx-auto" />
            <div className="h-11 bg-stone-200/80 rounded-xl w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

function MyMemorialItem({ mem, now, contractOwner, onRefetch, onUpdateMemorial }) {
  const chainId = useChainId();
  const contractAddress = getContractAddress(ACTIVE_CHAIN.id);
  const publicClient = usePublicClient({ chainId: ACTIVE_CHAIN.id });
  const { data: feeData } = useEstimateFeesPerGas({ chainId: ACTIVE_CHAIN.id });

  const { switchChainAsync } = useSwitchChain();
  const {
    wallets,
    ready,
    authenticated,
    wagmiAddress,
    connector,
    chain,
    accountChainId,
    embeddedWallet,
    activeAddress,
  } = useActiveWallet();

  const [isToggling, setIsToggling] = useState(false);
  // Synchronous lock: a fast double tap on a phone must never send two toggle_public transactions
  const toggleLockRef = useRef(false);
  // Strict boolean normalization — guards against 0n, undefined, null from contract
  const [localIsPublic, setLocalIsPublic] = useState(() => Boolean(mem.isPublic));

  // Sync from parent/contract updates — but SKIP while a toggle is in progress
  // to prevent stale RPC cache from overwriting the optimistic local state.
  useEffect(() => {
    if (!isToggling) {
      setLocalIsPublic(Boolean(mem.isPublic));
    }
  }, [mem.isPublic, isToggling]);

  // Read candle expiry from contract
  const { data: candleExpiryRaw, refetch: refetchCandleExpiry } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'candle_expires_at',
    args: [BigInt(mem.tokenId)],
    chainId: ACTIVE_CHAIN.id,
  });

  // Read total candles lit from contract
  const { data: totalCandlesRaw, refetch: refetchTotalCandles } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'total_candles_lit',
    args: [BigInt(mem.tokenId)],
    chainId: ACTIVE_CHAIN.id,
  });

  const candleExpiresAt = Number(candleExpiryRaw ?? mem?.candle_expires_at ?? mem?.candleExpiresAt ?? 0);
  const totalCandlesLit = Number(totalCandlesRaw ?? mem?.total_candles_lit ?? mem?.totalCandles ?? mem?.candleCount ?? 0);

  const { writeContractAsync } = useWriteContract();

  const handleTogglePublic = async () => {
    if (toggleLockRef.current) return;
    const isAuthorized = Boolean(activeAddress) || Boolean(wagmiAddress) || (ready && authenticated);
    if (!isAuthorized || !activeAddress) {
      alert("Please connect your wallet first.");
      return;
    }

    toggleLockRef.current = true;
    setIsToggling(true);
    setTxInProgress(true);
    try {
      const activeWallet = resolveActivePrivyWallet(wallets, activeAddress) || embeddedWallet || wallets[0];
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
            if (activeWallet?.switchChain) {
              await activeWallet.switchChain(ACTIVE_CHAIN.id);
            }
          } else if (switchChainAsync && connector) {
            await switchChainAsync({ chainId: ACTIVE_CHAIN.id });
          } else if (activeWallet?.switchChain) {
            await activeWallet.switchChain(ACTIVE_CHAIN.id);
          }
        } catch (switchErr) {
          console.error('Failed to switch network:', switchErr);
          alert(formatTxError(switchErr, `Please switch to ${ACTIVE_NETWORK_NAME} in your wallet.`));
          return;
        }
      }

      const gasConfig = {};
      if (feeData?.maxFeePerGas) {
        gasConfig.maxFeePerGas = (feeData.maxFeePerGas * 130n) / 100n;
      }
      if (feeData?.maxPriorityFeePerGas) {
        gasConfig.maxPriorityFeePerGas = (feeData.maxPriorityFeePerGas * 130n) / 100n;
      }

      console.log(`[toggle_public] Calling toggle_public for memorial #${mem.tokenId}, current isPublic=${localIsPublic}...`);
      const hash = await sendContractWithPrivyFallback({
        writeContractAsync,
        connector,
        wallets,
        activeAddress,
        txParams: {
          address: contractAddress,
          abi: CONTRACT_ABI,
          functionName: 'toggle_public',
          args: [BigInt(mem.tokenId)],
          chainId: ACTIVE_CHAIN.id,
          ...gasConfig,
        },
      });

      console.log(`[toggle_public] Tx submitted: ${hash}. Awaiting receipt...`);
      if (publicClient && hash) {
        const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
        console.log(`[toggle_public] Tx confirmed on-chain. Status: ${receipt.status}`);
        if (receipt.status !== 'success') {
          throw new Error('Transaction reverted');
        }
      }

      // 1. Compute the new value with strict boolean normalization
      const nextVal = !localIsPublic;
      console.log(`[toggle_public] Optimistic update: isPublic ${localIsPublic} → ${nextVal}`);

      // 2. Immediately toggle local state so button & badge switch on the fly
      setLocalIsPublic(nextVal);

      // 3. Optimistically update parent memorials list (all key aliases)
      if (typeof onUpdateMemorial === 'function') {
        onUpdateMemorial(mem.tokenId, {
          is_public: nextVal,
          isPublic: nextVal,
        });
      }

      // 4. Delayed background contract refetch — give Base Sepolia RPC nodes
      //    time to propagate the new state, preventing stale cache from
      //    overwriting our optimistic update via the useEffect sync guard.
      if (typeof onRefetch === 'function') {
        setTimeout(() => {
          onRefetch().catch((e) =>
            console.warn('[toggle_public] Background refetch error:', e)
          );
        }, 2500);
      }
    } catch (err) {
      console.error('Failed to toggle visibility:', err);
      alert(`Failed to update visibility: ${formatTxError(err, 'Transaction failed. Please try again.')}`);
    } finally {
      setTxInProgress(false);
      setIsToggling(false);
      toggleLockRef.current = false;
    }
  };

  return (
    <MemorialCard
      tokenId={mem.tokenId}
      petName={mem.petName}
      arweaveUri={mem.arweaveUri}
      arweaveTxId={mem.arweaveTxId || mem.arweaveUri}
      createdAt={mem.createdAt}
      isPublic={Boolean(localIsPublic)}
      isHidden={mem.isHidden}
      isBanned={mem.isBanned}
      isFlagged={mem.isFlagged}
      isOwner={true}
      isTogglingVisibility={isToggling}
      onToggleVisibility={handleTogglePublic}
      species={mem.species}
      category={mem.category}
      breed={mem.breed}
      metadata={mem.metadata}
      isMetadataLoaded={mem.isMetadataLoaded}
      memorial={mem}
      contractOwner={contractOwner}
      reportWeight={mem.reportWeight}
      onUpdate={onRefetch}
      refetchCandles={() => {
        refetchCandleExpiry();
        refetchTotalCandles();
      }}
      candleExpiresAt={candleExpiresAt}
      totalCandlesLit={totalCandlesLit}
      now={now}
    />
  );
}

export default function MyMemorials() {
  const {
    ready,
    authenticated,
    login,
    connectWallet,
    activeAddress: address,
    isWagmiConnected,
    isConnecting,
    isReconnecting,
  } = useActiveWallet();

  const contractAddress = getContractAddress(ACTIVE_CHAIN.id);
  const { data: contractOwner } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'owner',
    chainId: ACTIVE_CHAIN.id,
  });

  // Track if auth/wallet is initializing or reconnecting
  const isAuthLoading = (!ready && !address) || isConnecting || isReconnecting;
  const isConnected = Boolean(address) || ((authenticated || isWagmiConnected) && Boolean(address));

  const {
    memorials: allMemorials,
    isLoading,
    isLoadingMore,
    hasMore,
    loadMore,
    refetch,
    updateMemorial,
  } = useMemorials({
    pageSize: 48,
    publicOnly: false,
    ownerAddress: address,
    enabled: Boolean(address),
  });

  // Single shared clock for every card in the list (expired candles go out in real time).
  // Must stay above the early returns below to keep hook order stable.
  const now = useNow();

  // Defensive filtering for user's memorials
  const userMemorials = useMemo(() => {
    const userAddrLower = address ? String(address).toLowerCase() : '';
    if (!allMemorials || !userAddrLower) return [];
    return allMemorials.filter((m) => {
      if (!m?.owner) return false;
      return String(m.owner).toLowerCase() === userAddrLower;
    });
  }, [allMemorials, address]);

  // While authenticating/reconnecting or loading memorials for connected user, show graceful skeleton
  if (isAuthLoading || (isConnected && isLoading)) {
    return (
      <div className="pt-28 md:pt-32 pb-16 min-h-screen bg-[#fbf9f6]">
        <div className="max-w-[1200px] mx-auto px-6 md:px-16">
          <h1 className="text-3xl text-[#1b1c1a] mb-8" style={{ fontFamily: "'Libre Caslon Text', serif" }}>
            My Memorials
          </h1>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[0, 1, 2].map((i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Truly unauthenticated state (not connecting, not reconnecting, ready)
  if (!isConnected) {
    return (
      <div className="pt-28 md:pt-32 pb-16 min-h-screen bg-[#fbf9f6] flex items-center justify-center px-6">
        <div className="max-w-md w-full text-center p-8 bg-stone-50 border border-stone-200 rounded-[28px] shadow-sm space-y-6">
          <div className="w-16 h-16 rounded-full bg-[#ebddd5] flex items-center justify-center mx-auto text-[#8a4f36] shadow-sm">
            <span className="material-symbols-outlined text-3xl">mail</span>
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl text-[#1b1c1a]" style={{ fontFamily: "'Libre Caslon Text', serif" }}>
              Sign In to Continue
            </h2>
            <p className="text-sm text-[#53433e] leading-relaxed max-w-sm mx-auto">
              Enter your email to automatically create and connect your personal blockchain wallet — no crypto apps or extensions needed.
            </p>
          </div>
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => {
                clearManualDisconnectFlag();
                login({ loginMethods: ['email'] });
              }}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#8a4f36] hover:bg-[#723f2b] text-white px-7 py-3.5 rounded-2xl text-xs font-bold uppercase tracking-wider transition-all transform hover:scale-[1.01] active:scale-[0.99] shadow-md cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">mail</span>
              <span>Continue with Email</span>
            </button>
            <p className="text-xs text-[#8a4f36] font-medium">
              ✨ Creates your built-in wallet automatically via email
            </p>

            <div className="w-full flex items-center gap-3 py-2">
              <div className="flex-1 h-px bg-[#d8c2ba]/60" />
              <span className="text-[10px] font-semibold uppercase tracking-widest text-[#85736d]">
                Or for Web3 wallet users
              </span>
              <div className="flex-1 h-px bg-[#d8c2ba]/60" />
            </div>

            <button
              type="button"
              onClick={() => {
                clearManualDisconnectFlag();
                connectWallet();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-2xl text-xs font-semibold uppercase tracking-wider text-[#53433e] bg-white hover:bg-[#f5efe6] border border-[#d8c2ba] transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">account_balance_wallet</span>
              <span>Connect External Wallet</span>
            </button>
            {isMobileWithoutEthereum() && (
              <a
                href={getMetaMaskDappDeepLink()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-medium text-[#8a4f36] hover:bg-[#f5efe6] transition-colors"
              >
                <span className="material-symbols-outlined text-sm">open_in_new</span>
                <span>Open in MetaMask App</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (userMemorials.length === 0) {
    return (
      <div className="pt-28 md:pt-32 pb-16 min-h-screen bg-[#fbf9f6] flex items-center justify-center px-6">
        <div className="max-w-sm text-center space-y-5">
          <div className="w-20 h-20 rounded-full bg-[#ebddd5] flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-4xl text-[#8a4f36]">pets</span>
          </div>
          <h2 className="text-2xl text-[#1b1c1a]" style={{ fontFamily: "'Libre Caslon Text', serif" }}>No Memorials Yet</h2>
          <p className="text-sm text-[#53433e]">You haven't created any memorials. Honor a beloved companion today.</p>
          <div className="flex flex-col items-center gap-3">
            <Link
              to="/create"
              className="inline-flex items-center gap-2 bg-[#8a4f36] text-white px-6 py-3 rounded-2xl text-xs font-semibold uppercase tracking-wider hover:opacity-85 transition-opacity"
            >
              Create Memorial
            </Link>
            {hasMore && (
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={loadMore}
                className="text-xs font-semibold text-[#8a4f36] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {isLoadingMore ? 'Searching older memorials...' : 'Load Older Memorials'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-28 md:pt-32 pb-16 min-h-screen bg-[#fbf9f6]">
      <div className="max-w-[1200px] mx-auto px-6 md:px-16">
        <h1 className="text-3xl text-[#1b1c1a] mb-8" style={{ fontFamily: "'Libre Caslon Text', serif" }}>My Memorials</h1>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {userMemorials.map((mem) => (
            <CardErrorBoundary key={mem.tokenId}>
              <MyMemorialItem
                mem={mem}
                now={now}
                contractOwner={contractOwner}
                onRefetch={refetch}
                onUpdateMemorial={updateMemorial}
              />
            </CardErrorBoundary>
          ))}
        </div>
        {hasMore && (
          <div className="text-center pt-10">
            <button
              type="button"
              disabled={isLoadingMore}
              onClick={loadMore}
              className="bg-white border border-[#8a4f36] text-[#8a4f36] px-8 py-3 rounded-2xl text-xs font-semibold uppercase tracking-wider hover:bg-[#8a4f36] hover:text-white transition-colors duration-200 shadow-sm disabled:opacity-50 cursor-pointer"
            >
              {isLoadingMore ? 'Loading Older Memorials...' : 'Load Older Memorials'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
