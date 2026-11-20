import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReadContract } from 'wagmi';
import { CONTRACT_ABI } from '../config/contract';
import { ACTIVE_CHAIN, getContractAddress } from '../config/chains';
import MemorialCard from './MemorialCard';
import { CardErrorBoundary } from './ErrorBoundary';
import { useMemorials } from '../utils/useMemorials';
import { useNow } from '../hooks/useNow';

function SkeletonCard() {
  return (
    <div className="bg-surface rounded-[16px] border border-outline-variant/20 overflow-hidden group flex flex-col animate-pulse">
      <div className="relative h-64 overflow-hidden bg-surface-container-highest" />
      <div className="p-6 flex flex-col flex-grow">
        <div className="flex justify-between items-start mb-4">
          <div className="w-full space-y-2">
            <div className="h-6 bg-surface-container-highest rounded w-3/4" />
            <div className="h-3 bg-surface-container-highest rounded w-1/2" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Gallery() {
  const navigate = useNavigate();
  const contractAddress = getContractAddress(ACTIVE_CHAIN.id);

  // Single shared clock for every card in the catalog (expired candles go out in real time)
  const now = useNow();

  // State management
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [visibleCount, setVisibleCount] = useState(12);

  const { data: contractOwner } = useReadContract({
    address: contractAddress,
    abi: CONTRACT_ABI,
    functionName: 'owner',
    chainId: ACTIVE_CHAIN.id,
  });

  const {
    memorials: rawMemorials,
    isLoading,
    isLoadingMore,
    hasMore,
    loadMore,
    refetch,
  } = useMemorials({ pageSize: 24, publicOnly: true });

  // Aggregate all public and non-hidden memorials with sanitized metadata
  const allMemorials = useMemo(() => {
    if (!rawMemorials) return [];
    const items = [];
    try {
      rawMemorials.forEach((m) => {
        const isVisible = m.isVisible !== undefined ? m.isVisible : (!m.isHidden && !m.isBanned && m.isPublic);
        if (!isVisible) return; // Moderation & Privacy filters (is_memorial_visible)

        const meta = m.metadata && typeof m.metadata === 'object' ? m.metadata : {};
        const description = String(meta.description || meta.epitaph || m.description || m.story || '');
        const attrs = Array.isArray(meta.attributes) ? meta.attributes : [];
        const findAttr = (trait) =>
          attrs.find((a) => String(a?.trait_type || '').trim().toLowerCase() === trait.toLowerCase())?.value;
        const rawSpeciesVal = String(meta.species || findAttr('Species') || findAttr('Animal') || m.species || '').trim();
        const cleanSpecies = /^(companion|other|unknown|none)$/i.test(rawSpeciesVal) ? '' : rawSpeciesVal;
        const metaBreed = String(meta.breed || findAttr('Breed') || m.breed || '').trim();
        const metaCategory = String(meta.category || m.category || '').trim();

        const species = cleanSpecies;
        const breed = metaBreed;
        const category = (cleanSpecies || metaCategory).toLowerCase();

        items.push({
          tokenId: m.tokenId || m.id,
          petName: String(m.petName || ''),
          arweaveUri: String(m.arweaveUri || ''),
          createdAt: Number(m.createdAt || 0),
          isPublic: m.isPublic,
          isHidden: m.isHidden,
          isBanned: m.isBanned,
          isFlagged: m.isFlagged,
          owner: m.owner,
          metadata: m.metadata,
          isMetadataLoaded: Boolean(m.isMetadataLoaded),
          candleExpiresAt: Number(m.candleExpiresAt ?? m.candle_expires_at ?? 0),
          totalCandlesLit: Number(m.totalCandlesLit ?? m.total_candles_lit ?? 0),
          candleCount: Number(m.totalCandlesLit ?? m.candleCount ?? 0),
          reportWeight: Number(m.reportWeight ?? m.report_weight ?? 0),
          species,
          breed,
          category,
          description,
        });
      });
    } catch (err) {
      console.error('[Gallery] Error building allMemorials:', err);
    }
    return items;
  }, [rawMemorials]);

  // Dynamic category pill counts (case-insensitive matching for dog/Dog/Dogs, cat/Cat/Cats, horse/Horse/Horses)
  const categoryCounts = useMemo(() => {
    let dog = 0, cat = 0, horse = 0, other = 0;
    allMemorials.forEach((m) => {
      const sp = String(m.species || '').trim().toLowerCase();
      const br = String(m.breed || '').trim().toLowerCase();
      const catVal = String(m.category || '').trim().toLowerCase();
      const combined = `${sp} ${br} ${catVal}`;

      const isDog = /\bdogs?\b|canine|puppy|hound|retriever|terrier|shepherd|beagle|poodle|bulldog|husky|pug|corgi|labrador|dachshund|chihuahua|rottweiler|boxer|doberman|shiba|maltese|spaniel|collie|akita|samoyed/.test(combined);
      const isCat = /\bcats?\b|feline|kitten|siamese|persian|maine coon|ragdoll|bengal|sphynx|british shorthair|scottish fold/.test(combined);
      const isHorse = /\bhorses?\b|equine|stallion|mare|pony|foal|mustang|arabian|thoroughbred/.test(combined);
      if (isDog) dog++;
      else if (isCat) cat++;
      else if (isHorse) horse++;
      else other++;
    });
    return { all: allMemorials.length, dog, cat, horse, other };
  }, [allMemorials]);

  // Filter & Sort
  const filteredMemorials = useMemo(() => {
    let result = [...allMemorials];

    // 1. Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (m) =>
          (m.petName || '').toLowerCase().includes(q) ||
          (m.breed || '').toLowerCase().includes(q) ||
          (m.species || '').toLowerCase().includes(q) ||
          (m.category || '').toLowerCase().includes(q) ||
          (m.description || '').toLowerCase().includes(q)
      );
    }

    // 2. Category filter
    if (selectedCategory !== 'all') {
      result = result.filter((m) => {
        const sp = String(m.species || '').trim().toLowerCase();
        const br = String(m.breed || '').trim().toLowerCase();
        const catVal = String(m.category || '').trim().toLowerCase();
        const combined = `${sp} ${br} ${catVal}`;

        const isDog = /\bdogs?\b|canine|puppy|hound|retriever|terrier|shepherd|beagle|poodle|bulldog|husky|pug|corgi|labrador|dachshund|chihuahua|rottweiler|boxer|doberman|shiba|maltese|spaniel|collie|akita|samoyed/.test(combined);
        const isCat = /\bcats?\b|feline|kitten|siamese|persian|maine coon|ragdoll|bengal|sphynx|british shorthair|scottish fold/.test(combined);
        const isHorse = /\bhorses?\b|equine|stallion|mare|pony|foal|mustang|arabian|thoroughbred/.test(combined);
        if (selectedCategory === 'dog') return isDog;
        if (selectedCategory === 'cat') return isCat;
        if (selectedCategory === 'horse') return isHorse;
        if (selectedCategory === 'other') return !isDog && !isCat && !isHorse;
        return true;
      });
    }

    // 3. Sorting
    result.sort((a, b) => {
      if (sortBy === 'newest') {
        return b.tokenId - a.tokenId;
      }
      if (sortBy === 'oldest') {
        return a.tokenId - b.tokenId;
      }
      if (sortBy === 'candles') {
        return b.candleCount - a.candleCount;
      }
      return 0;
    });

    return result;
  }, [allMemorials, searchQuery, selectedCategory, sortBy]);

  return (
    <>
      {/* Hero Section */}
      {/* Mobile (< md): vertical composition (clean photo on top, cream panel with text below). Desktop (md+): unchanged side overlay. */}
      <section className="relative w-full min-h-[80vh] flex items-center bg-surface-container-low px-margin-mobile md:px-margin-desktop overflow-hidden max-md:min-h-0 max-md:items-start max-md:pt-[250px] max-md:bg-[#fbf9f6]">
        <div className="absolute inset-0 z-0 max-md:bottom-auto max-md:h-[340px]">
          <img
            alt="Hero background"
            className="w-full h-full object-cover object-center md:object-[62%_center] opacity-95 max-md:object-[48%_25%] max-md:opacity-100"
            src="https://lh3.googleusercontent.com/aida-public/AB6AXuDu5JCtYBQCGHxS5qbJCGOcTajrmvY_TBDdGeeEONM6t7A2e7Co2fBYROf8rqlRuRBZOgGJHLOQYnwaqJhdJyicxxv_bWDSDp5NBZN_dCxjVw3FETh7zEqKtVabByMFexHpU_4JLG1SDV48ugDHNzaREVwVxpZK3gFiM594mZbD_QCAoRU4-5MoIFmMb7NB6ZWuG40qCqSVnTCvEkEyHNpAId4jLjrLXDfS65tenaRaX1ObCg_b_gC5spbXOOoelVF_H6oHcxil0q8"
          />
          {/* Desktop side gradient (md+ only) */}
          <div className="absolute inset-0 bg-gradient-to-r from-[#FAF6F0]/95 via-[#FAF6F0]/75 via-35% to-transparent to-52% max-md:hidden" />
          {/* Mobile bottom-to-top cream gradient: top of the photo stays clean, bottom blends seamlessly into bg-surface (#fbf9f6) */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#fbf9f6] via-[#fbf9f6]/95 via-[22%] to-transparent to-[55%] md:hidden" />
        </div>
        <div className="relative z-10 max-w-container-max mx-auto w-full">
          <div className="flex flex-col justify-center space-y-stack-md py-20 md:max-w-[380px] lg:max-w-[400px] max-md:pt-0 max-md:pb-6 max-md:space-y-4">
            <h1 className="font-display-lg-mobile md:font-display-lg text-display-lg-mobile md:text-display-lg text-on-surface max-md:text-[32px] max-md:leading-[1.12]">
              Eternal memory for your beloved friend
            </h1>
            <p className="font-body-lg text-body-lg text-on-surface-variant max-w-[330px] max-md:max-w-none max-md:text-[16px] max-md:leading-[1.6]">
              Preserved on-chain forever. A sanctuary of peace, ensuring their legacy outlasts time itself.
            </p>
            <div className="pt-4 max-md:pt-2">
              <button
                onClick={() => navigate('/create')}
                className="bg-[#c27357] hover:bg-[#8a4f36] text-white px-8 py-4 rounded-[16px] font-label-md text-label-md font-semibold uppercase tracking-wider transition-colors shadow-sm cursor-pointer max-md:w-full max-md:min-h-[56px] max-md:text-[13px] max-md:tracking-[0.12em] max-md:shadow-[0_8px_20px_-6px_rgba(194,115,87,0.55)] max-md:active:scale-[0.98] max-md:active:bg-[#8a4f36]"
              >
                Create Eternal Memorial
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Trust Block (Web3 Explanation) */}
      <section className="py-24 max-md:pt-7 md:py-24 px-margin-mobile md:px-margin-desktop bg-surface max-w-container-max mx-auto">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <h2 className="font-headline-md text-headline-md text-on-surface mb-6">A Permanent Sanctuary</h2>
          <p className="font-body-lg text-body-lg text-on-surface-variant">
            Unlike traditional websites, memorials on Memory Chain are woven into the blockchain. They are permanent, immutable, and immune to server shutdowns. Your companion's memory belongs to you and time alone.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter">
          <div className="bg-surface-container-low p-8 rounded-xl border border-outline-variant/30 flex flex-col items-center text-center space-y-4 transition-transform hover:-translate-y-1 duration-300">
            <div className="w-16 h-16 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container mb-2">
              <span className="material-symbols-outlined text-3xl" style={{ fontVariationSettings: "'FILL' 0" }}>all_inclusive</span>
            </div>
            <h3 className="font-headline-sm text-headline-sm text-on-surface">Eternal Persistence</h3>
            <p className="font-body-sm text-body-sm text-on-surface-variant">Stored on decentralized networks, meaning no single entity can ever delete or alter the memorial.</p>
          </div>
          <div className="bg-surface-container-low p-8 rounded-xl border border-outline-variant/30 flex flex-col items-center text-center space-y-4 transition-transform hover:-translate-y-1 duration-300">
            <div className="w-16 h-16 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container mb-2">
              <span className="material-symbols-outlined text-3xl" style={{ fontVariationSettings: "'FILL' 0" }}>shield_lock</span>
            </div>
            <h3 className="font-headline-sm text-headline-sm text-on-surface">Immutable Record</h3>
            <p className="font-body-sm text-body-sm text-on-surface-variant">Every photo and tribute is cryptographically secured, preserving the pristine truth of their life.</p>
          </div>
          <div className="bg-surface-container-low p-8 rounded-xl border border-outline-variant/30 flex flex-col items-center text-center space-y-4 transition-transform hover:-translate-y-1 duration-300">
            <div className="w-16 h-16 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container mb-2">
              <span className="material-symbols-outlined text-3xl" style={{ fontVariationSettings: "'FILL' 0" }}>favorite</span>
            </div>
            <h3 className="font-headline-sm text-headline-sm text-on-surface">Compassionate Space</h3>
            <p className="font-body-sm text-body-sm text-on-surface-variant">Designed with gentle minimalism to provide a quiet place for reflection and remembrance.</p>
          </div>
        </div>
      </section>

      {/* Gallery Section */}
      <section className="py-24 px-margin-mobile md:px-margin-desktop bg-surface-container-low">
        <div className="max-w-container-max mx-auto">
          <div className="flex justify-between items-end mb-8">
            <h2 className="font-headline-md text-headline-md text-on-surface">In Loving Memory</h2>
            <div className="font-label-md text-label-md text-primary uppercase tracking-wider hidden sm:block">
              {isLoading ? 'Loading...' : `${filteredMemorials.length} Memorial${filteredMemorials.length !== 1 ? 's' : ''}`}
            </div>
          </div>

          {/* Control Panel: Search + Category Pills + Sort Dropdown */}
          <div className="bg-white rounded-2xl border border-[#d8c2ba]/30 p-6 mb-10 shadow-sm space-y-6">
            {/* Top Row: Search Input + Sort Dropdown */}
            <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
              {/* Search Input */}
              <div className="relative w-full md:w-96">
                <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[#85736d] text-lg pointer-events-none">
                  search
                </span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleCount(12);
                  }}
                  placeholder="Search by name, breed, or story..."
                  className="w-full pl-10 pr-10 py-2.5 bg-[#fbf9f6] border border-[#d8c2ba]/50 rounded-xl text-sm text-[#1b1c1a] placeholder-[#85736d] focus:border-[#8a4f36] focus:ring-1 focus:ring-[#8a4f36] outline-none transition-all"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setVisibleCount(12);
                    }}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#85736d] hover:text-[#1b1c1a] rounded-full text-xs transition-colors touch-manipulation"
                    aria-label="Clear search"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Sort Dropdown */}
              <div className="flex items-center gap-2 w-full md:w-auto justify-end">
                <span className="text-xs font-semibold tracking-wider uppercase text-[#85736d] whitespace-nowrap">
                  Sort by:
                </span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="bg-[#fbf9f6] border border-[#d8c2ba]/50 rounded-xl px-3 py-2 text-xs font-semibold text-[#1b1c1a] cursor-pointer focus:border-[#8a4f36] outline-none transition-colors"
                >
                  <option value="newest">Newest First</option>
                  <option value="candles">Most Lit Candles</option>
                  <option value="oldest">Oldest First</option>
                </select>
              </div>
            </div>

            {/* Category Pills */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#f0ece9]">
              {[
                { id: 'all', label: 'All', count: categoryCounts.all },
                { id: 'dog', label: 'Dogs', count: categoryCounts.dog },
                { id: 'cat', label: 'Cats', count: categoryCounts.cat },
                { id: 'horse', label: 'Horses', count: categoryCounts.horse },
                { id: 'other', label: 'Other', count: categoryCounts.other },
              ].map((cat) => {
                const isActive = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat.id);
                      setVisibleCount(12);
                    }}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all duration-200 flex items-center gap-2 ${
                      isActive
                        ? 'bg-[#8a4f36] text-white shadow-sm'
                        : 'bg-white text-[#53433e] border border-[#d8c2ba]/40 hover:bg-[#fbf9f6]'
                    }`}
                  >
                    <span>{cat.label}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                        isActive ? 'bg-white/20 text-white' : 'bg-[#f0ece9] text-[#85736d]'
                      }`}
                    >
                      {cat.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          
          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : filteredMemorials.length === 0 ? (
            /* Empathetic Empty State */
            <div className="bg-white rounded-2xl border border-[#d8c2ba]/30 p-12 text-center max-w-md mx-auto my-12 space-y-4 shadow-sm">
              <div className="w-16 h-16 rounded-full bg-[#f5efe6] text-2xl flex items-center justify-center mx-auto">
                🕯️
              </div>
              <h3
                className="text-xl font-headline-sm text-[#1b1c1a]"
                style={{ fontFamily: "'Libre Caslon Text', serif" }}
              >
                No memorials found
              </h3>
              <p className="text-sm text-[#53433e] leading-relaxed">
                We couldn't find any memorial matching your criteria. Try adjusting your search or filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('all');
                  setVisibleCount(12);
                }}
                className="inline-flex items-center gap-2 bg-[#8a4f36] text-white px-6 py-2.5 rounded-xl text-xs font-semibold uppercase tracking-wider hover:opacity-90 transition-opacity"
              >
                Reset All Filters
              </button>
            </div>
          ) : (
            <>
              {/* Grid of Memorial Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter">
                {filteredMemorials.slice(0, visibleCount).map((item) => (
                  <CardErrorBoundary key={item.tokenId}>
                    <MemorialCard
                      tokenId={item.tokenId}
                      petName={item.petName}
                      arweaveUri={item.arweaveUri}
                      arweaveTxId={item.arweaveUri}
                      createdAt={item.createdAt}
                      isPublic={item.isPublic}
                      isHidden={item.isHidden}
                      isBanned={item.isBanned}
                      isFlagged={item.isFlagged}
                      species={item.species}
                      category={item.category}
                      breed={item.breed}
                      memorial={item}
                      candleExpiresAt={item.candleExpiresAt}
                      totalCandlesLit={item.totalCandlesLit}
                      reportWeight={item.reportWeight}
                      contractOwner={contractOwner}
                      now={now}
                      onUpdate={refetch}
                    />
                  </CardErrorBoundary>
                ))}
              </div>

              {/* Load More Button */}
              {(filteredMemorials.length > visibleCount || hasMore) && (
                <div className="text-center pt-12">
                  <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={() => {
                      if (filteredMemorials.length > visibleCount) {
                        setVisibleCount((prev) => prev + 12);
                      } else if (hasMore && !isLoadingMore) {
                        setVisibleCount((prev) => prev + 24);
                        loadMore();
                      }
                    }}
                    className="bg-white border border-[#8a4f36] text-[#8a4f36] px-8 py-3.5 rounded-2xl text-xs font-semibold uppercase tracking-wider hover:bg-[#8a4f36] hover:text-white transition-colors duration-200 shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    {isLoadingMore
                      ? 'Loading Older Memorials...'
                      : filteredMemorials.length > visibleCount
                        ? `Show More Memorials (${filteredMemorials.length - visibleCount}${hasMore ? '+' : ''} remaining)`
                        : 'Load Older Memorials'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </>
  );
}

