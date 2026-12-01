import { useId } from 'react';

/**
 * Self-contained warm sanctuary fallback portrait shown when a memorial has no custom photo
 * or when all trusted Arweave gateways fail to return an image. Zero external Web2 requests.
 */
export default function MemorialFallbackPortrait({ label = 'In Loving Memory', compact = false }) {
  const uid = useId();
  const archGradId = `mc-fb-arch-${uid}`;
  const flameGradId = `mc-fb-flame-${uid}`;

  return (
    <div
      role="img"
      aria-label={label}
      className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#f6f0e8] via-[#ede2d5] to-[#e1d2c2] text-[#8a4f36] select-none px-4"
    >
      <div
        className={`rounded-full bg-[#fdfaf5]/85 border border-[#d8c2ba]/70 flex items-center justify-center shadow-xs ${
          compact ? 'w-20 h-20 mb-3' : 'w-16 h-16 mb-2.5'
        }`}
      >
        <svg
          viewBox="0 0 36 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className={compact ? 'w-10 h-11' : 'w-8 h-9'}
        >
          <defs>
            <linearGradient id={archGradId} x1="4" y1="2" x2="32" y2="38" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#D4A359" />
              <stop offset="55%" stopColor="#C87D65" />
              <stop offset="100%" stopColor="#B56B53" />
            </linearGradient>
            <linearGradient id={flameGradId} x1="18" y1="10" x2="18" y2="28" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FBBF24" />
              <stop offset="55%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#EA580C" />
            </linearGradient>
          </defs>
          <path
            d="M4.5 17.5C4.5 10.044 10.544 4 18 4C25.456 4 31.5 10.044 31.5 17.5V32.5C31.5 34.433 29.933 36 28 36H8C6.067 36 4.5 34.433 4.5 32.5V17.5Z"
            fill="#FDF8EE"
            stroke={`url(#${archGradId})`}
            strokeWidth="1.6"
          />
          <circle cx="18" cy="20.2" r="7.5" fill="#F59E0B" opacity="0.18" />
          <path
            d="M18 10.5C19.95 13.7 23.3 17.3 23.3 21.5C23.3 24.8 20.9 27.3 18 27.3C15.1 27.3 12.7 24.8 12.7 21.5C12.7 17.3 16.05 13.7 18 10.5Z"
            fill={`url(#${flameGradId})`}
          />
          <path
            d="M18 16.8C18.85 18.3 20 20 20 22C20 23.4 19.1 24.5 18 24.5C16.9 24.5 16 23.4 16 22C16 20 17.15 18.3 18 16.8Z"
            fill="#FEF3C7"
          />
          <path
            d="M13 30.2C14.6 31.05 16.3 31.5 18 31.5C19.7 31.5 21.4 31.05 23 30.2"
            stroke={`url(#${archGradId})`}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />
        </svg>
      </div>
      <span
        className="text-[11px] tracking-[0.18em] uppercase text-[#6e5a4f] font-medium text-center"
        style={{ fontFamily: "'Libre Caslon Text', Georgia, serif" }}
      >
        In Loving Memory
      </span>
    </div>
  );
}
