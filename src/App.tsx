import { useCallback, useEffect, useMemo, useState } from 'react';
import { List, Plus } from 'lucide-react';
import {
  DEFAULT_PROXY_SETTINGS,
  DEFAULT_SOURCES,
  type Channel,
  type EpgDataPayload,
  type PlaylistSource,
  type ProxySettings,
} from '../shared/types.ts';
import {
  loadCustomChannels,
  loadFavorites,
  loadHistory,
  loadLastChannelId,
  loadProxySettings,
  loadReminders,
  loadSavedSources,
  saveCustomChannels,
  saveFavorites,
  saveHistory,
  saveLastChannelId,
  saveProxySettings,
  saveReminders,
  saveSources,
  type ProgramReminder,
} from './lib/storage.ts';
import {
  buildEpgIndex,
  getNowAndNext,
  resolveEpgChannelId,
} from './lib/epgMatch.ts';
import { ChannelSidebar } from './components/ChannelSidebar.tsx';
import { VideoPlayer } from './components/VideoPlayer.tsx';
import { TvGuideView } from './components/TvGuideView.tsx';
import { FavoritesView } from './components/FavoritesView.tsx';
import { SettingsView } from './components/SettingsView.tsx';

type ActiveTab = 'live' | 'guide' | 'favorites' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('live');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [sources, setSources] = useState<PlaylistSource[]>(() => loadSavedSources());
  const [remoteChannels, setRemoteChannels] = useState<Channel[]>([]);
  const [customChannels, setCustomChannels] = useState<Channel[]>(() => loadCustomChannels());
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);

  const [favorites, setFavorites] = useState<Channel[]>(() => loadFavorites());
  const [history, setHistory] = useState<Channel[]>(() => loadHistory());
  const [reminders, setReminders] = useState<ProgramReminder[]>(() => loadReminders());
  const [proxySettings, setProxySettings] = useState<ProxySettings>(() => loadProxySettings());

  const [epg, setEpg] = useState<EpgDataPayload | null>(null);
  const [isLoadingPlaylists, setIsLoadingPlaylists] = useState(false);
  const [isLoadingEpg, setIsLoadingEpg] = useState(false);
  const [epgError, setEpgError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Merge custom imported channels first + remote deduplicated channels
  const allChannels = useMemo(() => {
    const seen = new Set<string>();
    const merged: Channel[] = [];
    for (const ch of customChannels) {
      if (!seen.has(ch.url)) {
        seen.add(ch.url);
        merged.push(ch);
      }
    }
    for (const ch of remoteChannels) {
      if (!seen.has(ch.url)) {
        seen.add(ch.url);
        merged.push(ch);
      }
    }
    return merged;
  }, [customChannels, remoteChannels]);

  const epgIndex = useMemo(() => buildEpgIndex(epg), [epg]);
  const selectedEpgId = useMemo(
    () => (selectedChannel && epg ? resolveEpgChannelId(selectedChannel, epgIndex) : null),
    [selectedChannel, epg, epgIndex]
  );
  const nowNext = useMemo(
    () => getNowAndNext(epg, selectedEpgId),
    [epg, selectedEpgId]
  );

  const favoriteUrlSet = useMemo(() => new Set(favorites.map((f) => f.url)), [favorites]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Load all enabled M3U playlists through the backend proxy
  const loadPlaylists = useCallback(
    async (sourceList: PlaylistSource[], force = false) => {
      const enabledM3u = sourceList.filter((s) => s.kind === 'm3u' && s.enabled);
      if (enabledM3u.length === 0) {
        setRemoteChannels([]);
        return;
      }

      setIsLoadingPlaylists(true);
      try {
        const res = await fetch('/api/playlists/load-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sources: enabledM3u, force }),
        });
        if (!res.ok) {
          throw new Error('Impossible de synchroniser les playlists.');
        }
        const data = (await res.json()) as {
          channels: Channel[];
          sourceStats: Array<{
            id: string;
            channelCount: number;
            latencyMs?: number;
            lastUpdated: number;
            error?: string;
          }>;
        };

        setRemoteChannels(data.channels || []);

        // Update source stats cleanly
        const statMap = new Map(data.sourceStats.map((st) => [st.id, st]));
        setSources((prev) =>
          prev.map((s) => {
            const st = statMap.get(s.id);
            if (!st) return s;
            return {
              ...s,
              channelCount: st.channelCount,
              latencyMs: st.latencyMs,
              lastUpdated: st.lastUpdated,
              error: st.error,
            };
          })
        );

        // Restore last watched channel seamlessly once on initial load
        setSelectedChannel((current) => {
          if (current) return current;
          const lastId = loadLastChannelId();
          if (lastId) {
            const hit = data.channels.find((c) => c.id === lastId);
            if (hit) return hit;
          }
          return null;
        });
      } catch {
        showToast('Certaines playlists sont temporairement inaccessibles.');
      } finally {
        setIsLoadingPlaylists(false);
      }
    },
    [showToast]
  );

  // Load XMLTV EPG guides through the backend gunzip parser
  const loadEpg = useCallback(async (sourceList: PlaylistSource[], force = false) => {
    const enabledEpgUrls = sourceList
      .filter((s) => s.kind === 'epg' && s.enabled)
      .map((s) => s.url);

    if (enabledEpgUrls.length === 0) {
      setEpg(null);
      return;
    }

    setIsLoadingEpg(true);
    setEpgError(null);
    try {
      const res = await fetch('/api/epg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: enabledEpgUrls, force }),
      });
      const data = (await res.json()) as EpgDataPayload & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Échec du chargement EPG XMLTV.');
      }
      setEpg(data);
    } catch (err) {
      setEpgError(
        err instanceof Error ? err.message : 'Erreur lors du chargement du guide EPG.'
      );
    } finally {
      setIsLoadingEpg(false);
    }
  }, []);

  // Initial sync of all 11 official sources on app launch
  useEffect(() => {
    void loadPlaylists(sources, false);
    void loadEpg(sources, false);
    // Run only once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectChannel = useCallback((channel: Channel) => {
    setSelectedChannel(channel);
    saveLastChannelId(channel.id);
    setActiveTab('live');
    setHistory((prev) => {
      const next = [channel, ...prev.filter((c) => c.url !== channel.url)].slice(0, 40);
      saveHistory(next);
      return next;
    });
  }, []);

  const handlePrevChannel = useCallback(() => {
    if (allChannels.length === 0) return;
    if (!selectedChannel) {
      handleSelectChannel(allChannels[0]);
      return;
    }
    const idx = allChannels.findIndex((c) => c.id === selectedChannel.id);
    const prevIdx = idx <= 0 ? allChannels.length - 1 : idx - 1;
    handleSelectChannel(allChannels[prevIdx]);
  }, [allChannels, selectedChannel, handleSelectChannel]);

  const handleNextChannel = useCallback(() => {
    if (allChannels.length === 0) return;
    if (!selectedChannel) {
      handleSelectChannel(allChannels[0]);
      return;
    }
    const idx = allChannels.findIndex((c) => c.id === selectedChannel.id);
    const nextIdx = idx < 0 || idx >= allChannels.length - 1 ? 0 : idx + 1;
    handleSelectChannel(allChannels[nextIdx]);
  }, [allChannels, selectedChannel, handleSelectChannel]);

  const handleToggleFavorite = useCallback(
    (channel: Channel) => {
      setFavorites((prev) => {
        const exists = prev.some((f) => f.url === channel.url);
        const next = exists
          ? prev.filter((f) => f.url !== channel.url)
          : [channel, ...prev];
        saveFavorites(next);
        showToast(
          exists
            ? `${channel.name} retirée des favoris.`
            : `${channel.name} ajoutée aux favoris.`
        );
        return next;
      });
    },
    [showToast]
  );

  const handleToggleReminder = useCallback(
    (reminder: ProgramReminder) => {
      setReminders((prev) => {
        const exists = prev.some((r) => r.program.id === reminder.program.id);
        const next = exists
          ? prev.filter((r) => r.program.id !== reminder.program.id)
          : [...prev, reminder].sort((a, b) => a.program.start - b.program.start);
        saveReminders(next);
        showToast(
          exists
            ? 'Rappel supprimé.'
            : `Programme « ${reminder.program.title} » mémorisé.`
        );
        return next;
      });
    },
    [showToast]
  );

  const handleRemoveReminder = useCallback((programId: string) => {
    setReminders((prev) => {
      const next = prev.filter((r) => r.program.id !== programId);
      saveReminders(next);
      return next;
    });
  }, []);

  const handleUpdateProxySettings = useCallback((next: ProxySettings) => {
    setProxySettings(next);
    saveProxySettings(next);
  }, []);

  const handleAddSource = useCallback(
    async (newSource: PlaylistSource) => {
      if (newSource.kind === 'm3u') {
        const res = await fetch('/api/playlists/fetch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: newSource, force: true }),
        });
        const data = (await res.json()) as {
          channelCount?: number;
          latencyMs?: number;
          channels?: Channel[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'URL playlist inaccessible.');
        }

        const enriched: PlaylistSource = {
          ...newSource,
          channelCount: data.channelCount ?? 0,
          latencyMs: data.latencyMs,
          lastUpdated: Date.now(),
        };

        setSources((prev) => {
          const next = [enriched, ...prev];
          saveSources(next);
          return next;
        });

        if (data.channels && data.channels.length > 0) {
          setRemoteChannels((prev) => [...data.channels!, ...prev]);
        }
      } else {
        const nextSources = [newSource, ...sources];
        setSources(nextSources);
        saveSources(nextSources);
        await loadEpg(nextSources, true);
      }
    },
    [sources, loadEpg]
  );

  const handleImportRawM3u = useCallback(
    async (sourceName: string, content: string): Promise<number> => {
      const sourceId = `local_${Date.now()}`;
      const res = await fetch('/api/playlists/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceName, sourceId, content }),
      });
      const data = (await res.json()) as { channels?: Channel[]; error?: string };
      if (!res.ok || !data.channels) {
        throw new Error(data.error || 'Format M3U invalide.');
      }
      if (data.channels.length === 0) {
        throw new Error('Aucune chaîne valide trouvée dans ce fichier.');
      }

      setCustomChannels((prev) => {
        const next = [...data.channels!, ...prev];
        saveCustomChannels(next);
        return next;
      });
      return data.channels.length;
    },
    []
  );

  const handleToggleSource = useCallback(
    (id: string) => {
      setSources((prev) => {
        const next = prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s));
        saveSources(next);
        void loadPlaylists(next, false);
        return next;
      });
    },
    [loadPlaylists]
  );

  const handleDeleteSource = useCallback((id: string) => {
    setSources((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveSources(next);
      return next;
    });
    setRemoteChannels((prev) => prev.filter((c) => c.sourceId !== id));
    showToast('Source supprimée.');
  }, [showToast]);

  const handleRefreshSource = useCallback(
    async (src: PlaylistSource) => {
      if (src.kind === 'epg') {
        await loadEpg(sources, true);
        return;
      }
      const res = await fetch('/api/playlists/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: src, force: true }),
      });
      const data = (await res.json()) as {
        channelCount?: number;
        latencyMs?: number;
        channels?: Channel[];
        error?: string;
      };
      if (res.ok && data.channels) {
        setSources((prev) =>
          prev.map((s) =>
            s.id === src.id
              ? {
                  ...s,
                  channelCount: data.channelCount,
                  latencyMs: data.latencyMs,
                  lastUpdated: Date.now(),
                  error: undefined,
                }
              : s
          )
        );
        setRemoteChannels((prev) => [
          ...data.channels!,
          ...prev.filter((c) => c.sourceId !== src.id),
        ]);
        showToast(`${src.name} actualisée (${data.channelCount} chaînes).`);
      } else {
        setSources((prev) =>
          prev.map((s) =>
            s.id === src.id ? { ...s, error: data.error || 'Échec de synchronisation' } : s
          )
        );
      }
    },
    [sources, loadEpg, showToast]
  );

  const handleRefreshAll = useCallback(() => {
    void loadPlaylists(sources, true);
    void loadEpg(sources, true);
    showToast('Synchronisation complète lancée…');
  }, [sources, loadPlaylists, loadEpg, showToast]);

  const handleClearServerCache = useCallback(async () => {
    await fetch('/api/cache/clear', { method: 'POST' });
  }, []);

  const handleResetDefaults = useCallback(() => {
    setSources(DEFAULT_SOURCES);
    saveSources(DEFAULT_SOURCES);
    setProxySettings(DEFAULT_PROXY_SETTINGS);
    saveProxySettings(DEFAULT_PROXY_SETTINGS);
    void loadPlaylists(DEFAULT_SOURCES, true);
    void loadEpg(DEFAULT_SOURCES, true);
    showToast('11 sources par défaut et proxy Turbo réinitialisés.');
  }, [loadPlaylists, loadEpg, showToast]);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    saveHistory([]);
  }, []);

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'live', label: 'Direct' },
    { id: 'guide', label: 'Guide TV' },
    { id: 'favorites', label: 'Favoris' },
    { id: 'settings', label: 'Paramètres' },
  ];

  return (
    <div className="h-screen w-full flex flex-col bg-[#090C10] text-slate-100 overflow-hidden">
      {/* Clean 3-Zone Top Bar */}
      <header className="h-14 shrink-0 px-4 sm:px-6 bg-[#0C1016] border-b border-white/8 flex items-center justify-between gap-8 z-30">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => setActiveTab('live')}
          className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          IPTV <span className="text-emerald-400">Sunugal</span> Pro
        </button>

        {/* Zone 2: Concise single-line navigation */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Navigation principale">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-400 rounded-full" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center gap-2 shrink-0">
          {activeTab === 'live' && (
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden p-2 rounded-lg bg-white/8 text-slate-200 hover:bg-white/12 cursor-pointer"
              aria-label="Afficher les chaînes"
            >
              <List className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter M3U
          </button>
        </div>
      </header>

      {/* Mobile navigation strip */}
      <nav
        className="md:hidden shrink-0 flex items-center justify-around bg-[#0C1016] border-b border-white/8"
        aria-label="Navigation mobile"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex-1 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 flex min-h-0 overflow-hidden relative">
        {activeTab === 'live' && (
          <>
            {/* Desktop channel rail */}
            <div className="hidden lg:flex h-full shrink-0">
              <ChannelSidebar
                channels={allChannels}
                sources={sources}
                favorites={favorites}
                selectedChannel={selectedChannel}
                epg={epg}
                isLoading={isLoadingPlaylists}
                onSelectChannel={handleSelectChannel}
                onToggleFavorite={handleToggleFavorite}
                onRefreshAll={handleRefreshAll}
              />
            </div>

            {/* Mobile channel drawer */}
            {mobileDrawerOpen && (
              <div
                className="lg:hidden fixed inset-0 z-40 bg-black/70 flex"
                onClick={() => setMobileDrawerOpen(false)}
              >
                <div
                  className="w-[88vw] max-w-sm h-full"
                  onClick={(e) => e.stopPropagation()}
                >
                  <ChannelSidebar
                    channels={allChannels}
                    sources={sources}
                    favorites={favorites}
                    selectedChannel={selectedChannel}
                    epg={epg}
                    isLoading={isLoadingPlaylists}
                    onSelectChannel={handleSelectChannel}
                    onToggleFavorite={handleToggleFavorite}
                    onRefreshAll={handleRefreshAll}
                    onCloseMobile={() => setMobileDrawerOpen(false)}
                  />
                </div>
              </div>
            )}

            <VideoPlayer
              channel={selectedChannel}
              proxySettings={proxySettings}
              isFavorite={selectedChannel ? favoriteUrlSet.has(selectedChannel.url) : false}
              onToggleFavorite={handleToggleFavorite}
              onPrevChannel={handlePrevChannel}
              onNextChannel={handleNextChannel}
              currentProgram={nowNext.current}
              nextProgram={nowNext.next}
              programProgress={nowNext.progress}
              onOpenGuide={() => setActiveTab('guide')}
              onChangeBufferProfile={(bufferProfile) =>
                handleUpdateProxySettings({ ...proxySettings, bufferProfile })
              }
              onToggleAutoProxy={() =>
                handleUpdateProxySettings({
                  ...proxySettings,
                  autoProxy: !proxySettings.autoProxy,
                })
              }
              totalChannelsLoaded={allChannels.length}
            />
          </>
        )}

        {activeTab === 'guide' && (
          <TvGuideView
            channels={allChannels}
            epg={epg}
            isLoadingEpg={isLoadingEpg}
            epgError={epgError}
            reminders={reminders}
            onRefreshEpg={() => void loadEpg(sources, true)}
            onPlayChannel={handleSelectChannel}
            onToggleReminder={handleToggleReminder}
          />
        )}

        {activeTab === 'favorites' && (
          <FavoritesView
            favorites={favorites}
            history={history}
            reminders={reminders}
            allChannels={allChannels}
            onPlayChannel={handleSelectChannel}
            onToggleFavorite={handleToggleFavorite}
            onClearHistory={handleClearHistory}
            onRemoveReminder={handleRemoveReminder}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            sources={sources}
            channels={allChannels}
            proxySettings={proxySettings}
            isLoadingPlaylists={isLoadingPlaylists}
            isLoadingEpg={isLoadingEpg}
            onAddSource={handleAddSource}
            onImportRawM3u={handleImportRawM3u}
            onToggleSource={handleToggleSource}
            onDeleteSource={handleDeleteSource}
            onRefreshSource={handleRefreshSource}
            onRefreshAll={handleRefreshAll}
            onUpdateProxySettings={handleUpdateProxySettings}
            onClearServerCache={handleClearServerCache}
            onResetDefaults={handleResetDefaults}
          />
        )}
      </main>

      {/* Non-intrusive toast confirmation */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-[#141C27] border border-emerald-500/30 text-sm text-white shadow-2xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
