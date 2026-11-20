import { useState, useEffect, useRef, useCallback } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import BrandLogo from './BrandLogo';
import SiteQrModal from './SiteQrModal';
import { useFundWallet } from '@privy-io/react-auth';
import { useSetActiveWallet } from '@privy-io/wagmi';
import { useDisconnect, usePublicClient } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import { ACTIVE_CHAIN, ACTIVE_NETWORK_NAME, getContractAddress, wagmiConfig } from '../config/chains';
import { CONTRACT_ABI } from '../config/contract';
import { clearOptimisticArweaveCache } from '../utils/arweave';
import {
  useActiveWallet,
  getPreferredWalletKey,
  getHiddenWalletsKey,
  readStoredPreferredWallet,
  setManualDisconnectFlag,
  clearManualDisconnectFlag,
  notifyWalletStateSync,
} from '../hooks/useActiveWallet';
import {
  isMobileWithoutEthereum,
  getMetaMaskDappDeepLink,
  syncReturningMobileWallet,
  closeStuckPrivyModalIfConnected,
  isPrivyWaitingForWalletModalOpen,
  isTxInProgress,
} from '../utils/mobileWallet';

/**
 * Compact active-wallet switcher shown in desktop and mobile menus when multiple wallets exist.
 */
function WalletSwitcher({ wallets, displayAddress, truncate, onSelect, variant = 'desktop' }) {
  if (!Array.isArray(wallets) || wallets.length <= 1) return null;
  const isMobile = variant === 'mobile';
  return (
    <div
      className={
        isMobile
          ? 'flex flex-col space-y-1.5 bg-[#f5efe6]/70 border border-outline-variant/15 rounded-xl p-2.5'
          : 'px-2 py-1.5 mb-1 rounded-lg bg-[#f5efe6]/70 border border-outline-variant/15'
      }
    >
      <div
        className={
          isMobile
            ? 'text-[11px] text-[#85736d] uppercase tracking-wider font-semibold px-1'
            : 'px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#85736d]'
        }
      >
        Switch Wallet ({wallets.length})
      </div>
      <div className="flex flex-col space-y-1">
        {wallets.map((w) => {
          const isActive =
            Boolean(displayAddress) &&
            w.address?.toLowerCase() === displayAddress.toLowerCase();
          const isEmbedded = w.walletClientType === 'privy';
          return (
            <button
              key={`${w.walletClientType || 'w'}:${w.address}`}
              type="button"
              onClick={() => onSelect(w)}
              className={`w-full text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                isMobile ? 'px-2.5 py-2 rounded-lg' : 'px-2 py-1.5 rounded-md'
              } ${
                isActive
                  ? 'bg-[#e8dcd2] text-[#6e3d28] font-semibold'
                  : isMobile
                    ? 'text-on-surface-variant hover:bg-[#efe4db]'
                    : 'text-on-surface hover:bg-surface-tint hover:text-on-primary'
              }`}
            >
              <span className={`flex items-center min-w-0 ${isMobile ? 'gap-2' : 'gap-1.5'}`}>
                <span className={`material-symbols-outlined shrink-0 ${isMobile ? 'text-[16px]' : 'text-[14px]'}`}>
                  {isActive ? 'radio_button_checked' : 'radio_button_unchecked'}
                </span>
                <span className="font-mono truncate">{truncate(w.address)}</span>
              </span>
              <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface/80 text-[#85736d] shrink-0">
                {isEmbedded ? 'Built-in' : 'External'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [siteQrOpen, setSiteQrOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const burgerButtonRef = useRef(null);
  const userMenuRef = useRef(null);
  const loggingOutRef = useRef(false);
  const creatingWalletRef = useRef(false);
  const resolvedMultiWalletKeyRef = useRef('');
  const { pathname } = useLocation();

  // Privy & Wagmi Hooks (via unified useActiveWallet)
  const queryClient = useQueryClient();
  const {
    ready,
    authenticated,
    login,
    connectWallet,
    logout,
    exportWallet,
    user,
    createWallet,
    walletConnectors,
    wallets,
    walletsReady,
    userId,
    preferredAddress,
    hiddenAddresses,
    preferredWallet,
    embeddedWallet,
    externalWallet,
    allEmbeddedWallets,
    visibleWallets,
    activeEmbeddedWallet,
    displayAddress,
    isUserAuthenticated,
    effectiveWagmiAddress,
    isStalePrivyWagmiConnection,
    wagmiAddress,
    isWagmiConnected,
    connector,
    wagmiStatus,
  } = useActiveWallet({ isLoggingOut });
  const { setActiveWallet } = useSetActiveWallet();
  const { fundWallet } = useFundWallet();
  const { disconnect, disconnectAsync } = useDisconnect();
  const publicClient = usePublicClient({ chainId: ACTIVE_CHAIN.id });
  const contractAddress = getContractAddress(ACTIVE_CHAIN.id);
  const lastSyncedWalletRef = useRef('');

  useEffect(() => {
    resolvedMultiWalletKeyRef.current = '';
  }, [userId]);

  // Combined logout: clear external wallet sessions, all Wagmi connections, Privy session, and sensitive caches
  // NOTE: Intentionally preserves per-user mc_preferred_wallet_${userId} and mc_hidden_wallets_${userId}.
  const handleLogout = async (closeFn) => {
    // Block the embedded-wallet auto-sync and prevent external wallet auto-reconnect after teardown
    loggingOutRef.current = true;
    lastSyncedWalletRef.current = '';
    setManualDisconnectFlag();
    setIsLoggingOut(true);
    if (closeFn) closeFn();

    const disconnectAllWagmiConnections = async () => {
      const connections = Array.from(wagmiConfig.state?.connections?.values?.() || []);
      for (const conn of connections) {
        if (!conn?.connector) continue;
        try {
          await disconnectAsync({ connector: conn.connector });
        } catch {
          try {
            disconnect({ connector: conn.connector });
          } catch {
            // ignore connector disconnect error
          }
        }
      }
      try {
        await disconnectAsync();
      } catch {
        try {
          disconnect();
        } catch {
          // ignore fallback disconnect error
        }
      }
      wagmiConfig.setState((prev) => ({
        ...prev,
        connections: new Map(),
        current: null,
        status: 'disconnected',
      }));
    };

    try {
      for (const w of wallets) {
        if (w.walletClientType !== 'privy' && typeof w.disconnect === 'function') {
          try {
            await w.disconnect();
          } catch {
            // ignore individual wallet disconnect error
          }
        }
      }
      await disconnectAllWagmiConnections(); // 1. Kills all Wagmi connections (embedded & external)
      if (authenticated) {
        await logout(); // 2. Ends Privy SIWE/email session if active
      }
      setManualDisconnectFlag();
      await disconnectAllWagmiConnections(); // 3. Clears any secondary Privy connector left in Wagmi state
      try {
        await wagmiConfig.storage?.removeItem?.('recentConnectorId');
        await wagmiConfig.storage?.removeItem?.('io.privy.wallet.disconnected');
        const targetToClear = preferredAddress
          ? allEmbeddedWallets.filter(
              (w) => w.address?.toLowerCase() === preferredAddress.toLowerCase(),
            )
          : allEmbeddedWallets.filter(
              (w) => !hiddenAddresses.includes(w.address?.toLowerCase()),
            );
        for (const w of targetToClear) {
          if (w?.address) {
            await wagmiConfig.storage?.removeItem?.(`io.privy.wallet.${w.address}.disconnected`);
          }
        }
        for (const w of allEmbeddedWallets) {
          if (w?.address && hiddenAddresses.includes(w.address.toLowerCase())) {
            await wagmiConfig.storage?.setItem?.(`io.privy.wallet.${w.address}.disconnected`, true);
          }
        }
      } catch {
        // ignore storage cleanup errors
      }
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem('mc_preferred_wallet_address');
          window.localStorage.removeItem('mc_hidden_wallets_default');
          const keysToRemove = [];
          for (let i = 0; i < window.localStorage.length; i += 1) {
            const k = window.localStorage.key(i);
            if (k && (k === 'draft_memorial' || k.startsWith('draft_memorial_'))) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => {
            try { window.localStorage.removeItem(k); } catch {}
          });
        }
        clearOptimisticArweaveCache();
        queryClient.clear();
        notifyWalletStateSync();
      } catch {
        // ignore cache cleanup errors
      }
    } catch (err) {
      console.error('[Logout] Error during logout:', err);
    } finally {
      setTimeout(() => {
        loggingOutRef.current = false;
        setIsLoggingOut(false);
      }, 300);
    }
  };

  useEffect(() => {
    if (isStalePrivyWagmiConnection) {
      wagmiConfig.setState((prev) => ({
        ...prev,
        connections: new Map(),
        current: null,
        status: 'disconnected',
      }));
    }
  }, [isStalePrivyWagmiConnection]);

  const showMobileMetaMaskDeepLink = isMobileWithoutEthereum();

  const hasAnyPrivyWallet =
    Boolean(
      user?.linkedAccounts?.some(
        (acc) => acc.type === 'wallet' && acc.walletClientType === 'privy',
      ),
    ) || allEmbeddedWallets.length > 0;

  // Manual fallback strictly guarded so no user with an existing embedded wallet can mint a second one.
  const handleManualCreateWallet = async () => {
    if (!ready || !walletsReady || !authenticated || isLoggingOut) return;
    if (hasAnyPrivyWallet || creatingWalletRef.current) return;
    creatingWalletRef.current = true;
    try {
      await createWallet();
    } catch (err) {
      console.warn('[Header] Manual createWallet blocked/failed:', err?.message || err);
    } finally {
      creatingWalletRef.current = false;
    }
  };

  const multiEmbeddedKey =
    ready && walletsReady && authenticated && !isLoggingOut && allEmbeddedWallets.length > 1
      ? `${userId}:${allEmbeddedWallets
          .map((w) => w.address?.toLowerCase())
          .filter(Boolean)
          .sort()
          .join(',')}`
      : '';

  // When Privy exposes >1 embedded wallets for an Email user, inspect contract ownership + Base ETH
  // balances via publicClient, auto-select the active wallet, and hide any empty duplicates.
  useEffect(() => {
    if (!multiEmbeddedKey || !publicClient || !contractAddress) return undefined;
    if (resolvedMultiWalletKeyRef.current === multiEmbeddedKey) return undefined;

    let cancelled = false;
    const resolvePrimaryEmbeddedWallet = async () => {
      try {
        let anyRpcSucceeded = false;
        const metricsList = await Promise.all(
          allEmbeddedWallets.map(async (wallet) => {
            const addressLower = wallet.address.toLowerCase();
            const [hasCreatedRes, joinedAtRes, balanceRes] = await Promise.all([
              publicClient
                .readContract({
                  address: contractAddress,
                  abi: CONTRACT_ABI,
                  functionName: 'has_created_memorial',
                  args: [wallet.address],
                })
                .then((val) => ({ ok: true, val }))
                .catch(() => ({ ok: false, val: false })),
              publicClient
                .readContract({
                  address: contractAddress,
                  abi: CONTRACT_ABI,
                  functionName: 'user_joined_at',
                  args: [wallet.address],
                })
                .then((val) => ({ ok: true, val }))
                .catch(() => ({ ok: false, val: 0n })),
              publicClient
                .getBalance({ address: wallet.address })
                .then((val) => ({ ok: true, val }))
                .catch(() => ({ ok: false, val: 0n })),
            ]);

            if (hasCreatedRes.ok || joinedAtRes.ok || balanceRes.ok) {
              anyRpcSucceeded = true;
            }
            const ownsMemorial = Boolean(hasCreatedRes.val) || BigInt(joinedAtRes.val || 0n) > 0n;
            const balanceBigInt = BigInt(balanceRes.val || 0n);
            return {
              wallet,
              addressLower,
              ownsMemorial,
              ownedCount: ownsMemorial ? 1 : 0,
              balanceBigInt,
              hasActivity: ownsMemorial || balanceBigInt > 0n,
            };
          }),
        );

        if (cancelled || !anyRpcSucceeded) return;

        const storedPreferredLower = readStoredPreferredWallet(userId).toLowerCase();
        const sorted = [...metricsList].sort((a, b) => {
          const ownsDiff = (b.ownsMemorial ? 1 : 0) - (a.ownsMemorial ? 1 : 0);
          if (ownsDiff !== 0) return ownsDiff;
          if (b.balanceBigInt !== a.balanceBigInt) {
            return b.balanceBigInt > a.balanceBigInt ? 1 : -1;
          }
          const prefA = a.addressLower === storedPreferredLower ? 1 : 0;
          const prefB = b.addressLower === storedPreferredLower ? 1 : 0;
          return prefB - prefA;
        });

        const winner = sorted[0]?.wallet;
        if (!winner?.address) return;

        const winnerLower = winner.address.toLowerCase();
        const emptyDuplicates = metricsList
          .filter((m) => m.addressLower !== winnerLower && !m.hasActivity)
          .map((m) => m.addressLower);

        resolvedMultiWalletKeyRef.current = multiEmbeddedKey;

        try {
          const prefKey = getPreferredWalletKey(userId);
          const hiddenKey = getHiddenWalletsKey(userId);
          if (prefKey) window.localStorage.setItem(prefKey, winnerLower);
          if (hiddenKey) window.localStorage.setItem(hiddenKey, JSON.stringify(emptyDuplicates));
          window.localStorage.removeItem('mc_preferred_wallet_address');
          window.localStorage.removeItem('mc_hidden_wallets_default');
          notifyWalletStateSync();
        } catch {
          // ignore localStorage write errors
        }

        try {
          const winnerConnectorId = `io.privy.wallet.${winner.address}`;
          await wagmiConfig.storage?.removeItem?.(`${winnerConnectorId}.disconnected`);
          await wagmiConfig.storage?.setItem?.('recentConnectorId', winnerConnectorId);
          for (const m of metricsList) {
            if (emptyDuplicates.includes(m.addressLower)) {
              await wagmiConfig.storage?.setItem?.(
                `io.privy.wallet.${m.wallet.address}.disconnected`,
                true,
              );
            }
          }
        } catch {
          // ignore wagmi storage errors
        }

        if (
          typeof setActiveWallet === 'function' &&
          wagmiAddress?.toLowerCase() !== winnerLower
        ) {
          lastSyncedWalletRef.current = `privy:${winnerLower}`;
          await setActiveWallet(winner);
        }
      } catch (err) {
        console.warn('[Header] Failed to resolve primary embedded wallet:', err?.message || err);
      }
    };

    resolvePrimaryEmbeddedWallet();
    return () => {
      cancelled = true;
    };
  }, [
    multiEmbeddedKey,
    publicClient,
    contractAddress,
    userId,
    setActiveWallet,
    wagmiAddress,
    allEmbeddedWallets,
  ]);

  // After F5 the Privy Email (embedded) wallet initializes later than wagmi, leaving wagmi's connector
  // disconnected while useWallets() already holds the wallet. Re-attach ONLY the embedded wallet here:
  // external wallets (MetaMask / WalletConnect) are restored by wagmi's own reconnect, and forcing them
  // would trigger extra prompts in mobile MetaMask.
  useEffect(() => {
    if (!ready || !authenticated || isLoggingOut || !embeddedWallet?.address) {
      lastSyncedWalletRef.current = '';
      return;
    }
    if (loggingOutRef.current || isTxInProgress()) return;
    if (wagmiStatus === 'connecting' || wagmiStatus === 'reconnecting') return;
    if (
      multiEmbeddedKey &&
      resolvedMultiWalletKeyRef.current !== multiEmbeddedKey &&
      !preferredAddress
    ) {
      return;
    }

    // Never hijack an external-wallet session: only Email users (or users with no external wallet)
    const prefersEmbedded = Boolean(user?.email) || !externalWallet;
    if (!prefersEmbedded) return;

    const targetEmbedded =
      (preferredWallet?.walletClientType === 'privy' ? preferredWallet : null) || embeddedWallet;
    const isAlreadyMatched =
      isWagmiConnected &&
      connector &&
      effectiveWagmiAddress &&
      (!preferredWallet ||
        preferredWallet.walletClientType !== 'privy' ||
        effectiveWagmiAddress.toLowerCase() === preferredWallet.address?.toLowerCase());

    if (isAlreadyMatched) {
      lastSyncedWalletRef.current = '';
      return;
    }

    if (typeof setActiveWallet === 'function' && targetEmbedded?.address) {
      const syncKey = `privy:${targetEmbedded.address.toLowerCase()}`;
      if (lastSyncedWalletRef.current !== syncKey) {
        lastSyncedWalletRef.current = syncKey;
        Promise.resolve(setActiveWallet(targetEmbedded)).catch((err) => {
          lastSyncedWalletRef.current = '';
          console.warn('[Header] setActiveWallet sync note:', err?.message || err);
        });
      }
    }
  }, [
    ready,
    authenticated,
    isLoggingOut,
    user,
    embeddedWallet,
    preferredWallet,
    preferredAddress,
    externalWallet,
    isWagmiConnected,
    connector,
    effectiveWagmiAddress,
    wagmiStatus,
    multiEmbeddedKey,
    setActiveWallet,
  ]);

  const handleSwitchWallet = async (targetWallet, closeFn) => {
    if (!targetWallet?.address) return;
    try {
      const normalized = targetWallet.address.toLowerCase();
      try {
        const prefKey = getPreferredWalletKey(userId);
        if (prefKey) window.localStorage.setItem(prefKey, normalized);
        window.localStorage.removeItem('mc_preferred_wallet_address');
        notifyWalletStateSync();
      } catch {
        // ignore storage write errors
      }
      if (typeof setActiveWallet === 'function') {
        await setActiveWallet(targetWallet);
      }
      try {
        const connectorId =
          targetWallet.walletClientType === 'privy'
            ? `io.privy.wallet.${targetWallet.address}`
            : targetWallet.meta?.id;
        if (connectorId) {
          await wagmiConfig.storage?.removeItem?.(`${connectorId}.disconnected`);
          await wagmiConfig.storage?.setItem?.('recentConnectorId', connectorId);
        }
      } catch {
        // ignore storage errors
      }
    } catch (err) {
      console.error('[Header] Failed to switch active wallet:', err);
    } finally {
      closeFn?.();
    }
  };

  const handleExportWallet = async (closeFn) => {
    const targetAddress = activeEmbeddedWallet?.address;
    closeFn?.();
    if (!targetAddress) return;
    try {
      await exportWallet({ address: targetAddress });
    } catch (err) {
      console.error('Export wallet error:', err);
    }
  };

  // Close the mobile burger menu and the desktop wallet menu on every route change (incl. browser Back)
  useEffect(() => {
    setMenuOpen(false);
    setUserMenuOpen(false);
    setSiteQrOpen(false);
  }, [pathname]);

  // Close the desktop wallet menu on an outside tap / click
  useEffect(() => {
    if (!userMenuOpen) return undefined;
    const handlePointerDown = (e) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [userMenuOpen]);

  // Once an address is available, dismiss any Privy modal stuck on "Waiting for MetaMask"
  // without sending any extra RPC requests to the wallet.
  useEffect(() => {
    if (displayAddress) {
      closeStuckPrivyModalIfConnected(true);
    }
  }, [displayAddress]);

  // Recover WalletConnect / mobile MetaMask connection ONLY when returning to Chrome while
  // the initial "Waiting for MetaMask" modal is open and no wallet address is connected yet.
  const handleVisibilityOrFocus = useCallback(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (isLoggingOut || isTxInProgress()) return;

    const alreadyConnected = Boolean(displayAddress);
    if (alreadyConnected) {
      closeStuckPrivyModalIfConnected(true);
      return;
    }

    if (!isPrivyWaitingForWalletModalOpen()) {
      return;
    }

    syncReturningMobileWallet({
      walletConnectors,
      wallets,
      hasConnectedAddress: alreadyConnected,
    });
  }, [walletConnectors, wallets, displayAddress, isLoggingOut]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handleVisibilityOrFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handleVisibilityOrFocus);
    };
  }, [handleVisibilityOrFocus]);

  // Clear residual browser focus on the mobile burger button when Privy modal closes or auth state changes
  useEffect(() => {
    burgerButtonRef.current?.blur();
  }, [authenticated, isUserAuthenticated, menuOpen]);

  const networkName = ACTIVE_NETWORK_NAME;
  const truncate = (addr) => addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : '';

  const handleShowPrivyWallet = async () => {
    if (displayAddress) {
      try {
        await fundWallet({
          address: displayAddress,
          options: { chain: ACTIVE_CHAIN },
        });
      } catch (err) {
        console.error('Fund wallet error:', err);
      }
    }
  };

  const handleFundForMemorial = async () => {
    if (displayAddress) {
      try {
        await fundWallet({
          address: displayAddress,
          options: {
            chain: ACTIVE_CHAIN,
            amount: '0.008',
            asset: 'native-currency',
          },
        });
      } catch (err) {
        console.error('Fund memorial error:', err);
      }
    }
  };

  return (
    <>
      <nav className="bg-surface/80 backdrop-blur-md border-b border-outline-variant/15 fixed top-0 w-full z-50 transition-all duration-300">
        <div className="flex justify-between items-center px-margin-mobile md:px-margin-desktop py-4 max-w-container-max mx-auto">
          
          {/* Logo & Site QR */}
          <div className="flex items-center gap-2">
            <BrandLogo className="animate-[fadeIn_1.5s_ease-in-out]" />
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setSiteQrOpen(true);
              }}
              title="Share Memory Chain QR"
              aria-label="Share Memory Chain QR"
              className="w-8 h-8 md:w-8.5 md:h-8.5 rounded-full bg-[#f5efe6]/90 hover:bg-[#ebddd2] border border-[#d8c2ba]/60 text-[#8a4f36] hover:text-[#6e3d28] inline-flex items-center justify-center transition-all duration-200 shadow-2xs hover:scale-105 active:scale-95 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[17px] leading-none">qr_code_2</span>
            </button>
          </div>

          {/* Desktop Nav */}
          <div className="hidden md:flex items-center space-x-8 font-body-md text-body-md">
            <NavLink
              to="/"
              className={({ isActive }) =>
                isActive 
                  ? 'text-primary font-bold'
                  : 'text-on-surface-variant hover:text-primary transition-colors cursor-pointer'
              }
            >
              Memorials
            </NavLink>
            <NavLink
              to="/my"
              className={({ isActive }) =>
                isActive 
                  ? 'text-primary font-bold'
                  : 'text-on-surface-variant hover:text-primary transition-colors cursor-pointer'
              }
            >
              My Memorials
            </NavLink>
            <NavLink
              to="/create"
              className={({ isActive }) =>
                isActive 
                  ? 'text-primary font-bold'
                  : 'text-on-surface-variant hover:text-primary transition-colors cursor-pointer'
              }
            >
              Create
            </NavLink>

            {/* Wallet / Network Logic */}
            <div className="flex items-center space-x-4">
              {isUserAuthenticated && (
                <span className="border border-outline-variant/30 text-on-surface-variant px-4 py-1.5 rounded-full text-sm">
                  {networkName}
                </span>
              )}
              {isUserAuthenticated ? (
                <div className="relative" ref={userMenuRef}>
                  <button
                    onClick={() => setUserMenuOpen(!userMenuOpen)}
                    className="border border-outline-variant/30 text-on-surface-variant px-4 py-1.5 rounded-full text-sm hover:bg-surface-tint hover:text-on-primary transition-colors flex items-center gap-2"
                  >
                    {truncate(displayAddress)}
                    <span className="material-symbols-outlined text-[16px]">expand_more</span>
                  </button>
                  {userMenuOpen && (
                    <div className="absolute right-0 mt-2 w-64 bg-surface border border-outline-variant/15 rounded-xl shadow-lg p-2 flex flex-col space-y-1 z-50">
                      {!displayAddress ? (
                        <div className="px-4 py-3 text-sm text-[#85736d] italic flex flex-col gap-2">
                          <span>Initializing wallet...</span>
                          {ready && walletsReady && authenticated && !hasAnyPrivyWallet && (
                            <button
                              type="button"
                              onClick={handleManualCreateWallet}
                              className="not-italic text-left text-xs font-semibold text-primary hover:underline cursor-pointer"
                            >
                              Create Built-in Wallet
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                          <WalletSwitcher
                            wallets={visibleWallets}
                            displayAddress={displayAddress}
                            truncate={truncate}
                            onSelect={(w) => handleSwitchWallet(w, () => setUserMenuOpen(false))}
                            variant="desktop"
                          />
                          <button
                            onClick={() => {
                              handleShowPrivyWallet();
                              setUserMenuOpen(false);
                            }}
                            className="text-left px-3 py-2 text-sm font-semibold text-primary hover:bg-surface-tint hover:text-on-primary transition-colors rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px]">add_card</span> + Fund Wallet
                          </button>
                          {activeEmbeddedWallet && (
                            <>
                              <button onClick={() => { handleShowPrivyWallet(); setUserMenuOpen(false); }} className="text-left px-3 py-2 text-sm text-on-surface hover:bg-surface-tint hover:text-on-primary transition-colors rounded-lg flex items-center gap-2 cursor-pointer">
                                <span className="material-symbols-outlined text-[18px]">qr_code</span> Receive Funds
                              </button>
                              <button onClick={() => { handleFundForMemorial(); setUserMenuOpen(false); }} className="text-left px-3 py-2 text-sm text-on-surface hover:bg-surface-tint hover:text-on-primary transition-colors rounded-lg flex items-center gap-2 cursor-pointer">
                                <span className="material-symbols-outlined text-[18px]">payments</span> Fund Memorial
                              </button>
                              <button onClick={() => handleExportWallet(() => setUserMenuOpen(false))} className="text-left px-3 py-2 text-sm text-on-surface hover:bg-surface-tint hover:text-on-primary transition-colors rounded-lg flex items-center gap-2 cursor-pointer">
                                <span className="material-symbols-outlined text-[18px]">key</span> Export Key
                              </button>
                            </>
                          )}
                          <div className="h-px bg-outline-variant/15 my-1" />
                          <button onClick={() => handleLogout(() => setUserMenuOpen(false))} className="text-left px-3 py-2 text-sm text-error hover:bg-error-container rounded-lg flex items-center gap-2">
                            <span className="material-symbols-outlined text-[18px]">logout</span> Disconnect
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      clearManualDisconnectFlag();
                      login({ loginMethods: ['email'] });
                    }}
                    disabled={!ready}
                    title="Sign in with Email — automatic built-in wallet"
                    className="bg-[#c27357] hover:bg-[#8a4f36] text-white px-5 py-2 rounded-full text-xs font-semibold uppercase tracking-wider transition-colors disabled:opacity-50 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px] text-white">mail</span>
                    <span>Sign in with Email</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      clearManualDisconnectFlag();
                      connectWallet();
                    }}
                    disabled={!ready}
                    title="Connect an external Web3 wallet (MetaMask, WalletConnect)"
                    className="border border-outline-variant/40 text-on-surface-variant px-4 py-2 rounded-full text-xs font-semibold uppercase tracking-wider hover:bg-surface-tint hover:text-white transition-colors disabled:opacity-50 outline-none focus:outline-none inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">account_balance_wallet</span>
                    <span>Connect Wallet</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Mobile burger */}
          <button
            ref={burgerButtonRef}
            type="button"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            className="md:hidden w-10 h-10 inline-flex items-center justify-center rounded-lg shrink-0 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
            onClick={(e) => {
              e.currentTarget.blur();
              setMenuOpen((prev) => !prev);
            }}
          >
            <span className="material-symbols-outlined text-on-surface-variant leading-none select-none">
              {menuOpen ? 'close' : 'menu'}
            </span>
          </button>
        </div>

        {/* Mobile dropdown */}
        {menuOpen && (
          <div className="md:hidden bg-surface border-t border-outline-variant/15 px-margin-mobile py-4 flex flex-col space-y-4 shadow-lg">
            <NavLink to="/" className="text-on-surface-variant text-body-md" onClick={() => setMenuOpen(false)}>Memorials</NavLink>
            <NavLink to="/my" className="text-on-surface-variant text-body-md" onClick={() => setMenuOpen(false)}>My Memorials</NavLink>
            <NavLink to="/create" className="text-on-surface-variant text-body-md" onClick={() => setMenuOpen(false)}>Create Memorial</NavLink>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setSiteQrOpen(true);
              }}
              title="Share Memory Chain QR"
              className="text-left text-on-surface-variant hover:text-primary text-body-md flex items-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px] text-[#8a4f36]">qr_code_2</span>
              <span>Share Memory Chain QR</span>
            </button>
            
            <div className="h-px bg-outline-variant/15 w-full my-2" />

            {isUserAuthenticated ? (
              <div className="flex flex-col space-y-4 pl-2">
                <span className="text-xs text-on-surface-variant uppercase tracking-wider font-bold">Wallet Actions</span>
                <WalletSwitcher
                  wallets={visibleWallets}
                  displayAddress={displayAddress}
                  truncate={truncate}
                  onSelect={(w) => handleSwitchWallet(w, () => setMenuOpen(false))}
                  variant="mobile"
                />
                <button
                  onClick={() => {
                    handleShowPrivyWallet();
                    setMenuOpen(false);
                  }}
                  className="text-left text-primary font-semibold text-body-md flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">add_card</span> + Fund Wallet
                </button>
                {activeEmbeddedWallet && (
                  <>
                    <button onClick={() => { handleShowPrivyWallet(); setMenuOpen(false); }} className="text-left text-on-surface-variant text-body-md flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">qr_code</span> Receive Funds
                    </button>
                    <button onClick={() => { handleFundForMemorial(); setMenuOpen(false); }} className="text-left text-on-surface-variant text-body-md flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">payments</span> Fund Memorial
                    </button>
                    <button onClick={() => handleExportWallet(() => setMenuOpen(false))} className="text-left text-on-surface-variant text-body-md flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">key</span> Export Private Key
                    </button>
                  </>
                )}
                <button
                  onClick={() => handleLogout(() => setMenuOpen(false))}
                  className="text-left text-error text-body-md flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">logout</span> Disconnect ({truncate(displayAddress)})
                </button>
              </div>
            ) : (
              <div className="flex flex-col space-y-3 pl-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setMenuOpen(false);
                    burgerButtonRef.current?.blur();
                    clearManualDisconnectFlag();
                    login({ loginMethods: ['email'] });
                  }}
                  disabled={!ready}
                  className="w-full text-left bg-[#f5efe6] hover:bg-[#ebddd5] border border-[#d8c2ba]/70 rounded-2xl px-4 py-3 disabled:opacity-50 flex items-center gap-3 outline-none focus:outline-none transition-colors"
                >
                  <span className="material-symbols-outlined text-[20px] text-[#8a4f36]">mail</span>
                  <div className="flex flex-col">
                    <span className="text-primary font-bold text-body-md leading-tight">Sign in with Email</span>
                    <span className="text-[11px] text-[#85736d] font-medium">Automatic built-in wallet</span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setMenuOpen(false);
                    burgerButtonRef.current?.blur();
                    clearManualDisconnectFlag();
                    connectWallet();
                  }}
                  disabled={!ready}
                  className="text-left text-on-surface-variant text-sm font-medium disabled:opacity-50 flex items-center gap-2 px-2 py-1 outline-none focus:outline-none"
                >
                  <span className="material-symbols-outlined text-[18px]">account_balance_wallet</span>
                  <span>Connect External Wallet</span>
                </button>
                {showMobileMetaMaskDeepLink && (
                  <a
                    href={getMetaMaskDappDeepLink()}
                    onClick={() => setMenuOpen(false)}
                    className="text-left text-[#8a4f36] font-medium text-xs flex items-center gap-2 px-2 hover:underline"
                  >
                    <span className="material-symbols-outlined text-[16px]">open_in_new</span>
                    <span>Open in MetaMask App</span>
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </nav>
      {siteQrOpen && <SiteQrModal isOpen={siteQrOpen} onClose={() => setSiteQrOpen(false)} />}
    </>
  );
}
