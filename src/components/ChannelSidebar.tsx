import { useMemo, useState } from 'react';
import { Search, Star, X, RefreshCw } from 'lucide-react';
import type { Channel, EpgDataPayload, PlaylistSource } from '../../shared/types.ts';
import {
  buildEpgIndex,
  getNowAndNext,
  resolveEpgChannelId,
} from '../lib/epgMatch.ts';
import { ChannelLogo } from './ChannelLogo.tsx';

interface ChannelSidebarProps {
  channels: Channel[];
  sources: PlaylistSource[];
  favorites: Channel[];
  selectedChannel: Channel | null;
  epg: EpgDataPayload | null;
  isLoading: boolean;
  onSelectChannel: (channel: Channel) => void;
  onToggleFavorite: (channel: Channel) => void;
  onRefreshAll: () => void;
  onCloseMobile?: () => void;
}

type QuickFilter = 'all' | 'favorites' | 'france' | 'sport' | 'golfe';

const PAGE_SIZE = 120;

export function ChannelSidebar({
  channels,
  sources,
  favorites,
  selectedChannel,
  epg,
  isLoading,
  onSelectChannel,
  onToggleFavorite,
  onRefreshAll,
  onCloseMobile,
}: ChannelSidebarProps) {
  const [search, setSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [selectedSourceId, setSelectedSourceId] = useState<string>('all');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.url)), [favorites]);
  const epgIndex = useMemo(() => buildEpgIndex(epg), [epg]);

  const m3uSources = useMemo(
    () => sources.filter((s) => s.kind === 'm3u' && s.enabled),
    [sources]
  );

  const availableGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ch of channels) {
      if (selectedSourceId !== 'all' && ch.sourceId !== selectedSourceId) continue;
      const g = ch.group || 'Général';
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60)
      .map(([name]) => name);
  }, [channels, selectedSourceId]);

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((ch) => {
      if (quickFilter === 'favorites' && !favoriteIds.has(ch.url)) return false;
      if (quickFilter === 'france') {
        const hay = `${ch.sourceId} ${ch.group} ${ch.language ?? ''} ${ch.country ?? ''} ${ch.name}`.toLowerCase();
        if (
          ch.sourceId !== 'iptv-fra' &&
          !hay.includes('french') &&
          !hay.includes('france') &&
          !hay.includes('fra') &&
          !hay.includes('senegal') &&
          !hay.includes('sénégal')
        ) {
          return false;
        }
      }
      if (quickFilter === 'sport') {
        const hay = `${ch.sourceId} ${ch.group} ${ch.name}`.toLowerCase();
        if (!hay.includes('sport') && !hay.includes('foot') && !hay.includes('bein') && !hay.includes('arena')) {
          return false;
        }
      }
      if (quickFilter === 'golfe') {
        if (!['iptv-qa', 'iptv-sa', 'iptv-ae'].includes(ch.sourceId)) return false;
      }

      if (selectedSourceId !== 'all' && ch.sourceId !== selectedSourceId) return false;
      if (selectedGroup !== 'all' && ch.group !== selectedGroup) return false;

      if (q) {
        const hay = `${ch.name} ${ch.group} ${ch.country ?? ''} ${ch.sourceName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [channels, quickFilter, favoriteIds, selectedSourceId, selectedGroup, search]);

  const visibleChannels = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  );

  const resetPaging = () => setVisibleCount(PAGE_SIZE);

  return (
    <aside className="w-full lg:w-[340px] xl:w-[360px] shrink-0 h-full bg-[#0C1016] border-r border-white/8 flex flex-col">
      {/* Search & header */}
      <div className="p-3.5 border-b border-white/8 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">Chaînes TV</h2>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {filteredChannels.length.toLocaleString('fr-FR')}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefreshAll}
              disabled={isLoading}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/8 transition-colors cursor-pointer disabled:opacity-40"
              title="Actualiser toutes les sources"
              aria-label="Actualiser toutes les sources"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/8 cursor-pointer"
                aria-label="Fermer la liste des chaînes"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetPaging();
            }}
            placeholder="Rechercher une chaîne, pays…"
            className="w-full rounded-lg bg-[#141A23] border border-white/10 pl-9 pr-8 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70 transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                resetPaging();
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Effacer la recherche"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Segmented quick filters */}
        <div className="flex items-center gap-1 bg-[#141A23] p-1 rounded-lg overflow-x-auto">
          {(
            [
              ['all', 'Toutes'],
              ['france', 'France'],
              ['sport', 'Sport'],
              ['golfe', 'Golfe'],
              ['favorites', 'Favoris'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setQuickFilter(key);
                resetPaging();
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                quickFilter === key
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Source & Category filters */}
        <div className="grid grid-cols-2 gap-2">
          <select
            value={selectedSourceId}
            onChange={(e) => {
              setSelectedSourceId(e.target.value);
              setSelectedGroup('all');
              resetPaging();
            }}
            aria-label="Filtrer par source"
            className="w-full rounded-md bg-[#141A23] border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-400/70"
          >
            <option value="all">Toutes sources</option>
            {m3uSources.map((src) => (
              <option key={src.id} value={src.id}>
                {src.name}
              </option>
            ))}
          </select>

          <select
            value={selectedGroup}
            onChange={(e) => {
              setSelectedGroup(e.target.value);
              resetPaging();
            }}
            aria-label="Filtrer par catégorie"
            className="w-full rounded-md bg-[#141A23] border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-400/70"
          >
            <option value="all">Toutes catégories</option>
            {availableGroups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scrollable channel rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
        {isLoading && channels.length === 0 ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="flex items-center gap-3 animate-pulse">
                <div className="w-10 h-10 rounded-lg bg-white/5 shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-3/4 rounded bg-white/5" />
                  <div className="h-2.5 w-1/2 rounded bg-white/5" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredChannels.length === 0 ? (
          <div className="p-6 text-center">
            <p className="text-sm font-medium text-slate-200 mb-1">
              Aucune chaîne trouvée
            </p>
            <p className="text-xs text-slate-400 mb-4">
              Essayez un autre mot-clé ou réinitialisez les filtres actifs.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setQuickFilter('all');
                setSelectedSourceId('all');
                setSelectedGroup('all');
                resetPaging();
              }}
              className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
            >
              Réinitialiser les filtres
            </button>
          </div>
        ) : (
          <>
            {visibleChannels.map((ch, idx) => {
              const isActive = selectedChannel?.id === ch.id;
              const isFav = favoriteIds.has(ch.url);
              const epgId = epg ? resolveEpgChannelId(ch, epgIndex) : null;
              const nowNext = epgId ? getNowAndNext(epg, epgId) : null;

              return (
                <div
                  key={ch.id}
                  onClick={() => {
                    onSelectChannel(ch);
                    onCloseMobile?.();
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectChannel(ch);
                      onCloseMobile?.();
                    }
                  }}
                  className={`group/row flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-emerald-500/12'
                      : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="w-6 text-[11px] font-mono text-slate-500 text-right tabular-nums shrink-0">
                    {idx + 1}
                  </span>

                  <ChannelLogo name={ch.name} src={ch.logo} size="md" />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className={`text-sm font-medium truncate ${
                          isActive ? 'text-emerald-300' : 'text-slate-100'
                        }`}
                      >
                        {ch.name}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(ch);
                        }}
                        className={`p-1 rounded transition-opacity shrink-0 cursor-pointer ${
                          isFav
                            ? 'text-amber-300 opacity-100'
                            : 'text-slate-500 opacity-0 group-hover/row:opacity-100 hover:text-amber-300'
                        }`}
                        aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-300' : ''}`} />
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {nowNext?.current ? (
                        <span className="text-slate-300">{nowNext.current.title}</span>
                      ) : (
                        <>
                          <span>{ch.group}</span>
                          {ch.quality && (
                            <>
                              <span className="mx-1" aria-hidden="true">·</span>
                              <span>{ch.quality}</span>
                            </>
                          )}
                        </>
                      )}
                    </p>

                    {nowNext?.current && (
                      <div className="w-full h-0.5 bg-white/10 rounded-full overflow-hidden mt-1.5">
                        <div
                          className="h-full bg-emerald-400"
                          style={{ width: `${nowNext.progress}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {filteredChannels.length > visibleCount && (
              <div className="p-3">
                <button
                  type="button"
                  onClick={() => setVisibleCount((v) => v + PAGE_SIZE)}
                  className="w-full py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/8 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
                >
                  Afficher plus ({(filteredChannels.length - visibleCount).toLocaleString('fr-FR')} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
