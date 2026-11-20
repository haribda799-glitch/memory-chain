import { Link } from 'react-router-dom';

const SECTIONS = {
  faq: {
    tabLabel: 'FAQ',
    path: '/faq',
    title: 'Frequently Asked Questions',
    subtitle: 'Answers about permanent Permaweb storage, tribute candles, privacy, and mobile wallets.',
    items: [
      {
        heading: 'What is Memory Chain?',
        body: 'Memory Chain is a decentralized sanctuary created to honor and preserve the memory of beloved pets forever on the blockchain.',
      },
      {
        heading: 'How does permanent storage work?',
        body: 'Pet portraits, stories, and metadata are permanently stored on the Arweave Permaweb, while memorial records and tribute candles are powered by smart contracts on the Base network. Once created, a memorial remains accessible forever without recurring subscriptions.',
      },
      {
        heading: 'How do tribute candles work?',
        body: "Anyone visiting a memorial can light a virtual candle in loving memory of a pet. Each candle is recorded on the Base blockchain and keeps the memorial's flame glowing.",
      },
      {
        heading: 'Can I keep a memorial private for my family?',
        body: 'Yes. In the "My Memorials" section, you can toggle any memorial between "Public" and "Hidden from Gallery". Hidden memorials do not appear in the public gallery but remain accessible to you and your loved ones via direct link or QR code.',
      },
      {
        heading: 'Why does my mobile wallet show an unverified domain warning on .ar.io?',
        body: 'Decentralized Permaweb gateways (*.ar.io) are occasionally flagged as unfamiliar by automated mobile wallet filters. Connecting to memorychain.ar.io is completely safe. For the smoothest experience on mobile devices, we recommend signing in directly with your Email via Privy.',
      },
    ],
  },
  support: {
    tabLabel: 'Support',
    path: '/support',
    title: 'Support',
    subtitle: 'Step-by-step guidance for signing in, funding your wallet, lighting candles, and sharing memorials.',
    items: [
      {
        heading: 'Signing In (Email Recommended for Mobile & Family)',
        body: 'The easiest way to use Memory Chain is by signing in with your Email. Powered by Privy, this automatically creates a secure, self-custodial wallet for you behind the scenes—no browser extensions, seed phrases, or external wallet apps required.',
      },
      {
        heading: 'Funding Your Wallet & Lighting Candles',
        body: 'Creating a memorial or lighting a candle requires a tiny network fee (gas) in Base ETH. You can top up your balance using the "+ Fund Wallet" button in the header or by sending a small amount of ETH on the Base network to your wallet address.',
      },
      {
        heading: 'Sharing a Memorial via QR Code',
        body: 'Every memorial page generates a unique QR code and permanent Permaweb link that you can share with family members, print in a photo album, or place on a physical keepsake.',
      },
    ],
  },
  privacy: {
    tabLabel: 'Privacy Policy',
    path: '/privacy',
    title: 'Privacy Policy',
    subtitle: 'How Memory Chain handles authentication and permanent decentralized records.',
    items: [
      {
        heading: 'No Centralized Data Harvesting',
        body: 'Memory Chain does not operate centralized databases to track, profile, or sell your personal information.',
      },
      {
        heading: 'Authentication & Embedded Wallets',
        body: 'Email sign-in is securely processed by Privy, generating a non-custodial wallet that only you control.',
      },
      {
        heading: 'Permanent Public Blockchain Records',
        body: 'By design, photos, pet names, dates, and tributes uploaded to the Arweave Permaweb and the Base blockchain are immutable and permanently stored across decentralized nodes. Toggling a memorial to "Hidden" removes it from our website\'s public gallery, while the underlying blockchain record remains permanent.',
      },
    ],
  },
  terms: {
    tabLabel: 'Terms of Service',
    path: '/terms',
    title: 'Terms of Service',
    subtitle: 'Guidelines and responsibilities for using the Memory Chain decentralized sanctuary.',
    items: [
      {
        heading: 'Respectful Use',
        body: 'Memory Chain is a space of remembrance and compassion. By using this service, you agree to upload only genuine pet memorials and refrain from posting offensive, unlawful, or copyright-infringing content.',
      },
      {
        heading: 'Decentralized & Irreversible Transactions',
        body: 'Because Memory Chain operates directly on the Base blockchain and the Arweave Permaweb, all published memorials and on-chain transactions are permanent and irreversible.',
      },
      {
        heading: 'Self-Custody & Disclaimer',
        body: 'Users are solely responsible for maintaining access to their connected wallets or email accounts. The application is provided "as is" on the decentralized Permaweb.',
      },
    ],
  },
};

const TAB_ORDER = ['faq', 'support', 'privacy', 'terms'];

export default function InfoPage({ section = 'faq' }) {
  const activeKey = SECTIONS[section] ? section : 'faq';
  const current = SECTIONS[activeKey];

  return (
    <div className="pt-28 md:pt-32 pb-16 min-h-screen bg-background">
      <div className="max-w-3xl mx-auto px-margin-mobile md:px-margin-desktop">
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
          >
            ← Back to Gallery
          </Link>
        </div>

        {/* Section Tabs */}
        <nav
          aria-label="Information sections"
          className="flex flex-wrap gap-2 mb-8 pb-4 border-b border-outline-variant/25"
        >
          {TAB_ORDER.map((key) => {
            const tab = SECTIONS[key];
            const isActive = key === activeKey;
            return (
              <Link
                key={key}
                to={tab.path}
                className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-primary text-on-primary shadow-xs'
                    : 'bg-surface-container-low text-on-surface-variant border border-outline-variant/30 hover:bg-surface-container hover:text-on-surface'
                }`}
              >
                {tab.tabLabel}
              </Link>
            );
          })}
        </nav>

        {/* Page Header */}
        <header className="mb-8">
          <h1
            className="text-3xl md:text-4xl text-on-surface leading-tight"
            style={{ fontFamily: "'Libre Caslon Text', Georgia, serif" }}
          >
            {current.title}
          </h1>
          <p className="mt-2.5 text-base leading-relaxed text-on-surface-variant">
            {current.subtitle}
          </p>
        </header>

        {/* Content Cards */}
        <div className="space-y-5">
          {current.items.map((item) => (
            <article
              key={item.heading}
              className="bg-surface-container-low border border-outline-variant/25 rounded-2xl p-6 md:p-7"
            >
              <h2
                className="text-lg md:text-xl text-on-surface mb-2.5"
                style={{ fontFamily: "'Libre Caslon Text', Georgia, serif" }}
              >
                {item.heading}
              </h2>
              <p className="text-base leading-relaxed text-on-surface-variant">
                {item.body}
              </p>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
