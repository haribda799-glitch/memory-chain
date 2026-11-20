import { useState, useEffect, useRef } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { useModalBehavior } from '../hooks/useModalBehavior';

const SITE_URL = 'https://memorychain.ar.io';

/** Legacy clipboard fallback (non-secure contexts / older browsers). */
function legacyCopy(text) {
  if (typeof document === 'undefined') return false;
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.readOnly = true;
  textArea.setAttribute('readonly', '');
  textArea.style.position = 'fixed';
  textArea.style.top = '-9999px';
  textArea.style.left = '0';
  textArea.style.opacity = '0';
  document.body.appendChild(textArea);
  let ok = false;
  try {
    textArea.focus();
    textArea.select();
    textArea.setSelectionRange(0, text.length);
    ok = document.execCommand('copy') === true;
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textArea);
  }
  return ok;
}

export default function SiteQrModal({ isOpen = false, onClose = () => {} }) {
  const [copyStatus, setCopyStatus] = useState('idle'); // 'idle' | 'copied' | 'failed'
  const [isClosing, setIsClosing] = useState(false);
  const copyTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const copied = copyStatus === 'copied';

  useEffect(() => () => {
    clearTimeout(copyTimerRef.current);
    clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    if (isOpen) return;
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = null;
  }, [isOpen]);

  const handleClose = () => {
    if (isClosing) return;
    setIsClosing(true);
    clearTimeout(copyTimerRef.current);
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setIsClosing(false);
      setCopyStatus('idle');
      onClose();
    }, 250);
  };

  useModalBehavior(isOpen, handleClose);

  const handleCopyLink = async () => {
    let ok = false;
    const canUseClipboardApi =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.clipboard?.writeText) &&
      typeof window !== 'undefined' &&
      window.isSecureContext;

    if (canUseClipboardApi) {
      try {
        await navigator.clipboard.writeText(SITE_URL);
        ok = true;
      } catch {
        ok = legacyCopy(SITE_URL);
      }
    } else {
      ok = legacyCopy(SITE_URL);
    }

    setCopyStatus(ok ? 'copied' : 'failed');
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyStatus('idle'), ok ? 2500 : 5000);
  };

  if (!isOpen && !isClosing) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-center overflow-y-auto p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-qr-modal-title"
    >
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity duration-300 ${
          isClosing ? 'opacity-0' : 'opacity-100'
        }`}
      />

      {/* Modal Card */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative my-auto w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain bg-[#fdfcfa] rounded-[24px] border border-[#d8c2ba]/50 shadow-2xl transition-all duration-300 ${
          isClosing ? 'opacity-0 scale-95' : 'opacity-100 scale-100'
        }`}
      >
        {/* Header */}
        <div className="relative px-6 pt-6 pb-4 text-center border-b border-[#f0e8e0]">
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="absolute top-3 right-3 w-10 h-10 rounded-full bg-[#f5f3f0] flex items-center justify-center hover:bg-[#e8e5e0] transition-colors cursor-pointer text-[#5A5047]"
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>

          <div className="w-12 h-12 rounded-full bg-[#C87D65]/12 flex items-center justify-center mx-auto mb-3 text-[#8a4f36] shadow-xs border border-[#C87D65]/20">
            <span className="material-symbols-outlined text-2xl">qr_code_2</span>
          </div>

          <h2
            id="site-qr-modal-title"
            className="text-xl text-[#1b1c1a] mb-1 font-serif tracking-tight"
            style={{ fontFamily: "'Libre Caslon Text', Georgia, serif" }}
          >
            Share Memory Chain
          </h2>
          <p className="text-xs text-[#53433e] leading-relaxed">
            Eternal sanctuary for beloved pets on the Permaweb
          </p>
        </div>

        {/* Content */}
        <div className="px-6 py-5 space-y-4 flex flex-col items-center">
          <div className="p-4 bg-white rounded-2xl border border-[#e9dfd3] shadow-sm flex items-center justify-center">
            <QRCodeCanvas
              value={SITE_URL}
              size={200}
              level="H"
              marginSize={2}
              bgColor="#FFFFFF"
              fgColor="#1B1C1A"
              className="w-44 h-44 md:w-48 md:h-48"
            />
          </div>

          <p className="text-xs font-mono text-[#5A5047] bg-[#f5f0eb] border border-[#e0d0c7] px-3 py-1.5 rounded-lg select-all">
            {SITE_URL}
          </p>

          <button
            type="button"
            onClick={handleCopyLink}
            className={`w-full py-2.5 px-4 rounded-xl font-bold transition-all uppercase tracking-wider text-xs cursor-pointer flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] ${
              copied
                ? 'bg-[#3b6344] text-white'
                : 'bg-[#8a4f36] hover:bg-[#723f2b] text-white hover:shadow-md'
            }`}
          >
            <span className="material-symbols-outlined text-base">
              {copied ? 'check' : 'content_copy'}
            </span>
            <span>{copied ? 'Copied!' : 'Copy Site Link'}</span>
          </button>

          {copyStatus === 'failed' && (
            <p role="alert" className="text-[11px] text-red-700 leading-relaxed text-center">
              Copy failed — please copy the link manually
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
