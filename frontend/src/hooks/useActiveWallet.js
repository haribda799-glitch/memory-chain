import { useState, useEffect, useMemo, useRef } from 'react';
import { usePrivy, useWallets } from '@privy-io/react-auth';
import { useAccount } from 'wagmi';

export const MANUAL_DISCONNECT_KEY = 'mc_manual_disconnect';
export const WALLET_STATE_SYNC_EVENT = 'mc-wallet-state-sync';

export const getPreferredWalletKey = (userId) =>
  userId ? `mc_preferred_wallet_${userId}` : '';

export const getHiddenWalletsKey = (userId) =>
  userId ? `mc_hidden_wallets_${userId}` : '';

export function readStoredPreferredWallet(userId) {
  if (!userId || typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return window.localStorage.getItem(getPreferredWalletKey(userId)) || '';
  } catch {
    return '';
  }
}

export function readStoredHiddenWallets(userId) {
  if (!userId || typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(getHiddenWalletsKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((addr) => String(addr || '').toLowerCase()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export function isManuallyDisconnected() {
  if (typeof window === 'undefined' || !window.sessionStorage) return false;
  try {
    return window.sessionStorage.getItem(MANUAL_DISCONNECT_KEY) === '1';
  } catch {
    return false;
  }
}

export function notifyWalletStateSync() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(WALLET_STATE_SYNC_EVENT));
  }
}

export function setManualDisconnectFlag() {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(MANUAL_DISCONNECT_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }
  notifyWalletStateSync();
}

export function clearManualDisconnectFlag() {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(MANUAL_DISCONNECT_KEY);
    } catch {
      // ignore storage errors
    }
  }
  notifyWalletStateSync();
}

/**
 * Unified, single-source-of-truth wallet resolution across Header, pages, and modals.
 * - Filters out hidden duplicate embedded wallets per Privy userId.
 * - Respects per-user preferred wallet selection (`mc_preferred_wallet_${userId}`).
 * - Respects `mc_manual_disconnect` in sessionStorage so external wallets never auto-reconnect after Disconnect.
 * - Matches `activeEmbeddedWallet` strictly to `displayAddress` (never falls back to another wallet for Export Key).
 */
export function useActiveWallet({ isLoggingOut = false } = {}) {
  const privy = usePrivy();
  const { ready, authenticated, user } = privy;
  const { wallets, ready: walletsReady } = useWallets();
  const account = useAccount();
  const {
    address: wagmiAddress,
    isConnected: isWagmiConnected,
    isConnecting,
    isReconnecting,
    connector,
    chain,
    chainId: accountChainId,
    status: wagmiStatus,
  } = account;

  const userId = user?.id || '';
  const [, setSyncVersion] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const bump = () => setSyncVersion((v) => v + 1);
    window.addEventListener(WALLET_STATE_SYNC_EVENT, bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener(WALLET_STATE_SYNC_EVENT, bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  const prevAuthenticatedRef = useRef(Boolean(ready && authenticated));

  useEffect(() => {
    const isNowAuthenticated = Boolean(ready && authenticated);
    if (isNowAuthenticated && !prevAuthenticatedRef.current && isManuallyDisconnected()) {
      clearManualDisconnectFlag();
    }
    prevAuthenticatedRef.current = isNowAuthenticated;
  }, [ready, authenticated]);

  const preferredAddress = readStoredPreferredWallet(userId);
  const hiddenAddresses = readStoredHiddenWallets(userId);
  const manuallyDisconnected = !authenticated && isManuallyDisconnected();

  const allEmbeddedWallets = useMemo(
    () => wallets.filter((w) => w.walletClientType === 'privy'),
    [wallets],
  );
  const filteredEmbeddedWallets = useMemo(
    () => allEmbeddedWallets.filter((w) => !hiddenAddresses.includes(w.address?.toLowerCase())),
    [allEmbeddedWallets, hiddenAddresses],
  );
  const embeddedWallets = useMemo(
    () => (filteredEmbeddedWallets.length > 0 ? filteredEmbeddedWallets : allEmbeddedWallets.slice(0, 1)),
    [filteredEmbeddedWallets, allEmbeddedWallets],
  );
  const externalWallets = useMemo(
    () => wallets.filter((w) => w.walletClientType !== 'privy'),
    [wallets],
  );
  const visibleWallets = useMemo(
    () =>
      wallets.filter(
        (w) =>
          w.walletClientType !== 'privy' ||
          embeddedWallets.some((ew) => ew.address?.toLowerCase() === w.address?.toLowerCase()),
      ),
    [wallets, embeddedWallets],
  );

  const isStalePrivyWagmiConnection =
    ready && !authenticated && Boolean(connector?.id?.startsWith('io.privy.wallet'));
  const isWagmiAddressHiddenDuplicate = Boolean(
    wagmiAddress && hiddenAddresses.includes(wagmiAddress.toLowerCase()),
  );
  const effectiveWagmiAddress =
    !isLoggingOut &&
    !manuallyDisconnected &&
    !isStalePrivyWagmiConnection &&
    !isWagmiAddressHiddenDuplicate
      ? wagmiAddress
      : undefined;

  const preferredWallet =
    (preferredAddress &&
      visibleWallets.find((w) => w.address?.toLowerCase() === preferredAddress.toLowerCase())) ||
    null;

  const embeddedWallet =
    (effectiveWagmiAddress &&
      embeddedWallets.find(
        (w) => w.address?.toLowerCase() === effectiveWagmiAddress.toLowerCase(),
      )) ||
    (preferredWallet?.walletClientType === 'privy' ? preferredWallet : null) ||
    embeddedWallets[0] ||
    null;

  const externalWallet =
    (effectiveWagmiAddress &&
      externalWallets.find(
        (w) => w.address?.toLowerCase() === effectiveWagmiAddress.toLowerCase(),
      )) ||
    (preferredWallet && preferredWallet.walletClientType !== 'privy' ? preferredWallet : null) ||
    externalWallets[0] ||
    null;

  const userPrimaryWalletAddress =
    user?.wallet?.address && !hiddenAddresses.includes(user.wallet.address.toLowerCase())
      ? user.wallet.address
      : '';

  const displayAddress =
    isLoggingOut || manuallyDisconnected
      ? ''
      : effectiveWagmiAddress ||
        preferredWallet?.address ||
        externalWallet?.address ||
        embeddedWallet?.address ||
        userPrimaryWalletAddress ||
        visibleWallets[0]?.address ||
        '';

  // Strictly match displayAddress so Export Key never exposes a different wallet's key
  const activeEmbeddedWallet =
    (displayAddress &&
      embeddedWallets.find(
        (w) => w.address?.toLowerCase() === displayAddress.toLowerCase(),
      )) ||
    null;

  const isUserAuthenticated =
    !isLoggingOut &&
    !manuallyDisconnected &&
    (Boolean(displayAddress) || (ready && authenticated));

  return {
    ...privy,
    wallets,
    walletsReady,
    userId,
    preferredAddress,
    hiddenAddresses,
    preferredWallet,
    embeddedWallet,
    externalWallet,
    allEmbeddedWallets,
    embeddedWallets,
    externalWallets,
    visibleWallets,
    activeEmbeddedWallet,
    displayAddress,
    activeAddress: displayAddress,
    isUserAuthenticated,
    manuallyDisconnected,
    effectiveWagmiAddress,
    isStalePrivyWagmiConnection,
    wagmiAddress,
    isWagmiConnected,
    isConnecting,
    isReconnecting,
    connector,
    chain,
    accountChainId,
    wagmiStatus,
  };
}

export default useActiveWallet;
