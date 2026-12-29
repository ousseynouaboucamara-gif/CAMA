import { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  PictureInPicture2,
  SkipBack,
  SkipForward,
  RefreshCw,
  Star,
  SlidersHorizontal,
  ShieldCheck,
  Activity,
  Tv,
  AlertTriangle,
  Wifi,
  Expand,
} from 'lucide-react';
import type {
  Channel,
  EpgProgram,
  PlaybackStats,
  ProxySettings,
} from '../../shared/types.ts';
import {
  formatDurationMinutes,
  formatHourMinute,
} from '../lib/epgMatch.ts';
import { ChannelLogo } from './ChannelLogo.tsx';

interface VideoPlayerProps {
  channel: Channel | null;
  proxySettings: ProxySettings;
  isFavorite: boolean;
  onToggleFavorite: (channel: Channel) => void;
  onPrevChannel: () => void;
  onNextChannel: () => void;
  currentProgram: EpgProgram | null;
  nextProgram: EpgProgram | null;
  programProgress: number;
  onOpenGuide: () => void;
  onChangeBufferProfile: (profile: ProxySettings['bufferProfile']) => void;
  onToggleAutoProxy: () => void;
  totalChannelsLoaded: number;
}

interface QualityLevel {
  index: number;
  label: string;
  height: number;
  bitrate: number;
}

function buildProxiedUrl(channel: Channel, settings: ProxySettings): string {
  const params = new URLSearchParams();
  params.set('url', channel.url);
  params.set('ua', settings.userAgentPreset);
  if (channel.referrer) params.set('ref', channel.referrer);
  if (channel.userAgent) params.set('cua', channel.userAgent);
  return `/api/proxy/stream?${params.toString()}`;
}

export function VideoPlayer({
  channel,
  proxySettings,
  isFavorite,
  onToggleFavorite,
  onPrevChannel,
  onNextChannel,
  currentProgram,
  nextProgram,
  programProgress,
  onOpenGuide,
  onChangeBufferProfile,
  onToggleAutoProxy,
  totalChannelsLoaded,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [objectFit, setObjectFit] = useState<'contain' | 'cover'>('contain');
  const [showControls, setShowControls] = useState(true);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [activeRoute, setActiveRoute] = useState<'proxy' | 'direct'>(
    proxySettings.autoProxy ? 'proxy' : 'direct'
  );
  const [attemptedFailover, setAttemptedFailover] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<number>(-1);
  const [audioTracks, setAudioTracks] = useState<Array<{ id: number; name: string }>>([]);
  const [selectedAudio, setSelectedAudio] = useState<number>(-1);
  const [subtitleTracks, setSubtitleTracks] = useState<Array<{ id: number; name: string }>>([]);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1);

  const [probeState, setProbeState] = useState<{
    loading: boolean;
    result: string | null;
  }>({ loading: false, result: null });

  const [stats, setStats] = useState<PlaybackStats>({
    mode: proxySettings.autoProxy ? 'proxy' : 'direct',
    resolution: '—',
    fps: null,
    bandwidthMbps: null,
    bufferedSeconds: 0,
    droppedFrames: 0,
    latencyMs: null,
    codec: 'HLS',
    isBuffering: false,
    retries: 0,
  });

  const retryCountRef = useRef(0);
  const hideTimerRef = useRef<number | null>(null);

  // Sync preferred route whenever channel or autoProxy setting changes
  useEffect(() => {
    setActiveRoute(proxySettings.autoProxy ? 'proxy' : 'direct');
    setAttemptedFailover(false);
    setErrorMsg(null);
    setProbeState({ loading: false, result: null });
    retryCountRef.current = 0;
  }, [channel?.id, proxySettings.autoProxy]);

  const scheduleHideControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (!showSettingsMenu) setShowControls(false);
    }, 3200);
  }, [showSettingsMenu]);

  // Attach HLS / native playback engine
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setErrorMsg(null);
    setIsConnecting(true);
    setLevels([]);
    setSelectedLevel(-1);
    setAudioTracks([]);
    setSelectedAudio(-1);
    setSubtitleTracks([]);
    setSelectedSubtitle(-1);

    const streamUrl =
      activeRoute === 'proxy'
        ? buildProxiedUrl(channel, proxySettings)
        : channel.url;

    const isDirectFile = /\.(mp4|webm|ogg)(\?|$)/i.test(channel.url);

    const bufferConfig =
      proxySettings.bufferProfile === 'turbo'
        ? {
            maxBufferLength: 60,
            maxMaxBufferLength: 120,
            backBufferLength: 30,
            fragLoadingMaxRetry: proxySettings.maxRetries,
            manifestLoadingMaxRetry: proxySettings.maxRetries,
            levelLoadingMaxRetry: proxySettings.maxRetries,
            fragLoadingTimeOut: 25000,
            manifestLoadingTimeOut: 20000,
          }
        : proxySettings.bufferProfile === 'balanced'
          ? {
              maxBufferLength: 30,
              maxMaxBufferLength: 60,
              backBufferLength: 20,
              fragLoadingMaxRetry: Math.max(3, proxySettings.maxRetries - 1),
              manifestLoadingMaxRetry: 4,
              levelLoadingMaxRetry: 4,
              fragLoadingTimeOut: 18000,
              manifestLoadingTimeOut: 15000,
            }
          : {
              maxBufferLength: 15,
              maxMaxBufferLength: 30,
              backBufferLength: 10,
              fragLoadingMaxRetry: 3,
              manifestLoadingMaxRetry: 3,
              levelLoadingMaxRetry: 3,
              fragLoadingTimeOut: 12000,
              manifestLoadingTimeOut: 10000,
            };

    setStats((prev) => ({
      ...prev,
      mode: activeRoute,
      resolution: '—',
      bandwidthMbps: null,
      bufferedSeconds: 0,
      isBuffering: true,
      retries: retryCountRef.current,
    }));

    const triggerFailoverOrError = (message: string) => {
      if (proxySettings.autoFailover && !attemptedFailover) {
        const nextRoute = activeRoute === 'proxy' ? 'direct' : 'proxy';
        setAttemptedFailover(true);
        retryCountRef.current += 1;
        setActiveRoute(nextRoute);
        return;
      }
      setIsConnecting(false);
      setStats((prev) => ({ ...prev, isBuffering: false }));
      setErrorMsg(message);
    };

    if (!isDirectFile && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: -1,
        capLevelToPlayerSize: false,
        abrEwmaDefaultEstimate: 2_500_000,
        abrBandWidthFactor: 0.9,
        abrBandWidthUpFactor: 0.7,
        fragLoadingRetryDelay: 800,
        manifestLoadingRetryDelay: 800,
        levelLoadingRetryDelay: 800,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 6,
        ...bufferConfig,
      });

      hlsRef.current = hls;
      hls.attachMedia(video);

      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(streamUrl);
      });

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        setIsConnecting(false);
        const mappedLevels: QualityLevel[] = data.levels
          .map((lvl, index) => ({
            index,
            height: lvl.height || 0,
            bitrate: lvl.bitrate || 0,
            label:
              lvl.height > 0
                ? `${lvl.height}p`
                : lvl.bitrate > 0
                  ? `${Math.round(lvl.bitrate / 1000)} kbps`
                  : `Niveau ${index + 1}`,
          }))
          .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
        setLevels(mappedLevels);

        if (hls.audioTracks && hls.audioTracks.length > 0) {
          setAudioTracks(
            hls.audioTracks.map((t, idx) => ({
              id: idx,
              name: t.name || t.lang || `Audio ${idx + 1}`,
            }))
          );
          setSelectedAudio(hls.audioTrack);
        }

        if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
          setSubtitleTracks(
            hls.subtitleTracks.map((t, idx) => ({
              id: idx,
              name: t.name || t.lang || `Sous-titre ${idx + 1}`,
            }))
          );
          setSelectedSubtitle(hls.subtitleTrack);
        }

        void video.play().catch(() => {
          // Autoplay may be muted-blocked; keep play button accessible
        });
      });

      hls.on(Hls.Events.FRAG_LOADED, (_evt, data) => {
        setIsConnecting(false);
        const loadedStats = data.frag.stats;
        if (loadedStats && loadedStats.total > 0 && loadedStats.loading.end > loadedStats.loading.start) {
          const durationSec = (loadedStats.loading.end - loadedStats.loading.start) / 1000;
          const mbps = (loadedStats.total * 8) / (durationSec * 1_000_000);
          setStats((prev) => ({
            ...prev,
            bandwidthMbps: Number.isFinite(mbps) ? Number(mbps.toFixed(1)) : prev.bandwidthMbps,
            latencyMs: Math.round(loadedStats.loading.first - loadedStats.loading.start),
            isBuffering: false,
          }));
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              if (retryCountRef.current < 2) {
                retryCountRef.current += 1;
                setStats((prev) => ({ ...prev, retries: retryCountRef.current }));
                hls.startLoad();
              } else {
                triggerFailoverOrError(
                  "Flux temporairement inaccessible. Le serveur distant refuse la connexion ou est hors ligne."
                );
              }
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              if (retryCountRef.current < 3) {
                retryCountRef.current += 1;
                hls.recoverMediaError();
              } else {
                triggerFailoverOrError(
                  "Format vidéo incompatible ou flux interrompu par la source."
                );
              }
              break;
            default:
              triggerFailoverOrError(
                "Impossible de démarrer ce flux. Essayez de basculer le mode Proxy/Direct."
              );
              break;
          }
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || isDirectFile) {
      video.src = streamUrl;
      video.load();
      void video.play().catch(() => {});
    } else {
      setErrorMsg("Ce navigateur ne prend pas en charge la lecture HLS.");
      setIsConnecting(false);
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [
    channel?.id,
    channel?.url,
    activeRoute,
    proxySettings.bufferProfile,
    proxySettings.userAgentPreset,
    proxySettings.maxRetries,
    proxySettings.autoFailover,
    attemptedFailover,
    reloadNonce,
  ]);

  // Poll real playback health telemetry from video + hls instance
  useEffect(() => {
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || !channel) return;

      let bufferedSeconds = 0;
      try {
        if (video.buffered.length > 0) {
          const end = video.buffered.end(video.buffered.length - 1);
          bufferedSeconds = Math.max(0, Number((end - video.currentTime).toFixed(1)));
        }
      } catch {
        bufferedSeconds = 0;
      }

      const resolution =
        video.videoWidth > 0 && video.videoHeight > 0
          ? `${video.videoWidth}×${video.videoHeight}`
          : '—';

      let droppedFrames = 0;
      if (typeof video.getVideoPlaybackQuality === 'function') {
        droppedFrames = video.getVideoPlaybackQuality().droppedVideoFrames;
      }

      const hls = hlsRef.current;
      const bwEstimate =
        hls && hls.bandwidthEstimate > 0
          ? Number((hls.bandwidthEstimate / 1_000_000).toFixed(1))
          : null;

      setStats((prev) => ({
        ...prev,
        mode: activeRoute,
        resolution,
        bufferedSeconds,
        droppedFrames,
        bandwidthMbps: prev.bandwidthMbps ?? bwEstimate,
      }));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [channel, activeRoute]);

  // Track fullscreen changes
  useEffect(() => {
    const handleFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFs);
    return () => document.removeEventListener('fullscreenchange', handleFs);
  }, []);

  // Keyboard shortcuts for lightning-fast zapping
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (!channel) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMute();
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onPrevChannel();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onNextChannel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  };

  const handleVolumeChange = (val: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = val;
    v.muted = val === 0;
    setVolume(val);
    setIsMuted(val === 0);
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen().catch(() => {});
    } else {
      void document.exitFullscreen().catch(() => {});
    }
  };

  const togglePip = async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP unsupported states
    }
  };

  const handleSelectQuality = (index: number) => {
    setSelectedLevel(index);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = index;
    }
  };

  const handleSelectAudio = (id: number) => {
    setSelectedAudio(id);
    if (hlsRef.current) {
      hlsRef.current.audioTrack = id;
    }
  };

  const handleSelectSubtitle = (id: number) => {
    setSelectedSubtitle(id);
    if (hlsRef.current) {
      hlsRef.current.subtitleTrack = id;
    }
  };

  const handleManualReconnect = () => {
    retryCountRef.current = 0;
    setAttemptedFailover(false);
    setErrorMsg(null);
    setReloadNonce((n) => n + 1);
  };

  const handleProbeStream = async () => {
    if (!channel) return;
    setProbeState({ loading: true, result: null });
    try {
      const res = await fetch('/api/proxy/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: channel.url }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        statusCode?: number;
        latencyMs?: number | null;
        error?: string;
      };
      if (data.ok) {
        setProbeState({
          loading: false,
          result: `Accessible (HTTP ${data.statusCode} · ${data.latencyMs ?? 0} ms)`,
        });
      } else {
        setProbeState({
          loading: false,
          result: data.error || `Indisponible (HTTP ${data.statusCode || 0})`,
        });
      }
    } catch {
      setProbeState({
        loading: false,
        result: 'Test réseau impossible.',
      });
    }
  };

  // Standby screen when no channel is selected yet
  if (!channel) {
    return (
      <div className="flex-1 flex flex-col bg-[#090C10] min-w-0">
        <div className="relative flex-1 min-h-[360px] flex items-center justify-center overflow-hidden">
          <img
            src="/src/assets/images/broadcast_standby_backdrop_1798567871215.jpg"
            alt="Régie IPTV Sunugal Pro"
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090C10] via-[#090C10]/65 to-[#090C10]/55" />
          <div className="relative z-10 max-w-xl px-8 text-center">
            <p className="text-xs font-medium tracking-wider text-emerald-400 mb-3">
              Proxy anti-coupure actif
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white mb-4 [text-wrap:balance]">
              Sélectionnez une chaîne pour démarrer le direct
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed mb-8">
              {totalChannelsLoaded > 0
                ? `${totalChannelsLoaded.toLocaleString('fr-FR')} chaînes chargées depuis vos sources M3U et prêtes en lecture adaptative.`
                : 'Synchronisation des 11 sources M3U et du guide XMLTV en cours…'}
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onNextChannel}
                disabled={totalChannelsLoaded === 0}
                className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Lancer la première chaîne
              </button>
              <button
                type="button"
                onClick={onOpenGuide}
                className="px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Ouvrir le Guide TV
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[#090C10] min-w-0 overflow-y-auto">
      {/* Main video stage */}
      <div
        ref={containerRef}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => !showSettingsMenu && setShowControls(false)}
        className="relative w-full aspect-video max-h-[72vh] bg-black overflow-hidden group select-none"
      >
        <video
          ref={videoRef}
          playsInline
          onPlay={() => {
            setIsPlaying(true);
            setIsConnecting(false);
          }}
          onPause={() => setIsPlaying(false)}
          onWaiting={() => setStats((p) => ({ ...p, isBuffering: true }))}
          onPlaying={() => {
            setIsConnecting(false);
            setStats((p) => ({ ...p, isBuffering: false }));
          }}
          onClick={togglePlay}
          className={`w-full h-full ${objectFit === 'cover' ? 'object-cover' : 'object-contain'} cursor-pointer`}
        />

        {/* Subtle connecting overlay */}
        {(isConnecting || stats.isBuffering) && !errorMsg && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/45">
            <div className="w-10 h-10 rounded-full border-2 border-emerald-500/30 border-t-emerald-400 animate-spin mb-3" />
            <p className="text-sm font-medium text-slate-100">
              {isConnecting
                ? `Connexion via ${activeRoute === 'proxy' ? 'Proxy Turbo' : 'Direct'}…`
                : 'Mise en mémoire tampon…'}
            </p>
            <p className="text-xs text-slate-400 mt-1">{channel.name}</p>
          </div>
        )}

        {/* Friendly French error recovery screen */}
        {errorMsg && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090C10]/95 p-6 text-center z-20">
            <AlertTriangle className="w-9 h-9 text-amber-400 mb-3" />
            <h2 className="text-lg font-semibold text-white mb-2">
              Interruption sur {channel.name}
            </h2>
            <p className="text-sm text-slate-300 max-w-md mb-5 leading-relaxed">
              {errorMsg}
            </p>
            {probeState.result && (
              <p className="text-xs font-mono text-slate-400 mb-4 tabular-nums">
                Diagnostic : {probeState.result}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleManualReconnect}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Réessayer
              </button>
              <button
                type="button"
                onClick={() => {
                  setAttemptedFailover(true);
                  setActiveRoute((r) => (r === 'proxy' ? 'direct' : 'proxy'));
                }}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-white text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                Passer en {activeRoute === 'proxy' ? 'Direct' : 'Proxy Turbo'}
              </button>
              <button
                type="button"
                onClick={handleProbeStream}
                disabled={probeState.loading}
                className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-sm transition-colors whitespace-nowrap cursor-pointer"
              >
                {probeState.loading ? 'Test…' : 'Tester le flux'}
              </button>
              <button
                type="button"
                onClick={onNextChannel}
                className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-sm transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                Suivante
                <SkipForward className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Top overlay bar (channel identity) */}
        <div
          className={`absolute top-0 inset-x-0 px-5 pt-4 pb-10 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-start justify-between gap-4 transition-opacity duration-200 z-10 ${
            showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <ChannelLogo name={channel.name} src={channel.logo} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-semibold text-white truncate">
                  {channel.name}
                </h2>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-300 truncate">
                <span>{channel.group}</span>
                {channel.country && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{channel.country}</span>
                  </>
                )}
                {channel.quality && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{channel.quality}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className={activeRoute === 'proxy' ? 'text-emerald-400' : 'text-amber-300'}>
                  {activeRoute === 'proxy' ? 'Proxy Turbo' : 'Direct'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onToggleFavorite(channel)}
            className={`p-2 rounded-lg border transition-colors shrink-0 cursor-pointer ${
              isFavorite
                ? 'bg-amber-400/20 border-amber-400/40 text-amber-300'
                : 'bg-black/40 border-white/15 text-slate-200 hover:bg-black/60'
            }`}
            aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          >
            <Star className={`w-4 h-4 ${isFavorite ? 'fill-amber-300' : ''}`} />
          </button>
        </div>

        {/* Bottom control bar */}
        <div
          className={`absolute bottom-0 inset-x-0 px-4 sm:px-5 pb-3.5 pt-12 bg-gradient-to-t from-black/90 via-black/50 to-transparent transition-opacity duration-200 z-10 ${
            showControls || !isPlaying || showSettingsMenu
              ? 'opacity-100'
              : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Program live progress bar if EPG matched */}
          {currentProgram && (
            <div className="mb-3">
              <div className="flex items-center justify-between text-xs text-slate-200 mb-1.5 gap-3">
                <span className="truncate font-medium">
                  En cours : {currentProgram.title}
                </span>
                <span className="font-mono tabular-nums text-slate-300 shrink-0">
                  {formatHourMinute(currentProgram.start)} – {formatHourMinute(currentProgram.stop)}
                </span>
              </div>
              <div className="w-full h-1 bg-white/20 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-all duration-500"
                  style={{ width: `${programProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            {/* Left controls */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={togglePlay}
                className="p-2 rounded-lg text-white hover:bg-white/15 transition-colors cursor-pointer"
                aria-label={isPlaying ? 'Pause' : 'Lecture'}
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={onPrevChannel}
                className="p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                aria-label="Chaîne précédente"
                title="Chaîne précédente (Flèche haut)"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onNextChannel}
                className="p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                aria-label="Chaîne suivante"
                title="Chaîne suivante (Flèche bas)"
              >
                <SkipForward className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-1.5 ml-1">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                  aria-label={isMuted ? 'Activer le son' : 'Couper le son'}
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  className="hidden sm:block w-20 accent-emerald-400 cursor-pointer"
                />
              </div>

              <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 ml-2 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Direct
              </span>
            </div>

            {/* Right controls */}
            <div className="flex items-center gap-1 relative">
              <button
                type="button"
                onClick={handleManualReconnect}
                className="p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                title="Rafraîchir le flux"
                aria-label="Rafraîchir le flux"
              >
                <RefreshCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setObjectFit((f) => (f === 'contain' ? 'cover' : 'contain'))}
                className="hidden sm:flex p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                title={objectFit === 'contain' ? 'Remplir l’écran' : 'Ajuster l’image'}
                aria-label="Format d'image"
              >
                <Expand className="w-4 h-4" />
              </button>

              {/* Settings popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowSettingsMenu((s) => !s)}
                  className={`p-2 rounded-lg transition-colors cursor-pointer ${
                    showSettingsMenu
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-200 hover:bg-white/15'
                  }`}
                  aria-label="Réglages lecture et qualité"
                  title="Qualité, Proxy et Audio"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>

                {showSettingsMenu && (
                  <div className="absolute right-0 bottom-12 w-72 rounded-xl bg-[#11161D]/95 backdrop-blur-md border border-white/12 shadow-2xl p-4 z-30 space-y-4">
                    <div>
                      <p className="text-xs font-medium text-slate-400 mb-2">
                        Mode de connexion
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 bg-black/40 p-1 rounded-lg">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveRoute('proxy');
                            if (!proxySettings.autoProxy) onToggleAutoProxy();
                          }}
                          className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                            activeRoute === 'proxy'
                              ? 'bg-emerald-500 text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Proxy Turbo
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveRoute('direct')}
                          className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                            activeRoute === 'direct'
                              ? 'bg-white text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Direct
                        </button>
                      </div>
                    </div>

                    <div>
                      <p className="text-xs font-medium text-slate-400 mb-2">
                        Boost tampon anti-coupure
                      </p>
                      <div className="grid grid-cols-3 gap-1 bg-black/40 p-1 rounded-lg">
                        {(
                          [
                            ['standard', 'Standard'],
                            ['balanced', 'Équilibré'],
                            ['turbo', 'Max'],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => onChangeBufferProfile(key)}
                            className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                              proxySettings.bufferProfile === key
                                ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {levels.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-1.5">
                          Qualité vidéo
                        </p>
                        <select
                          value={selectedLevel}
                          onChange={(e) => handleSelectQuality(Number(e.target.value))}
                          className="w-full rounded-lg bg-[#18202A] border border-white/10 text-sm text-white px-3 py-1.5 focus:outline-none focus:border-emerald-400"
                        >
                          <option value={-1}>Automatique (adaptatif)</option>
                          {levels.map((lvl) => (
                            <option key={lvl.index} value={lvl.index}>
                              {lvl.label}
                              {lvl.bitrate > 0
                                ? ` · ${(lvl.bitrate / 1_000_000).toFixed(1)} Mbps`
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {audioTracks.length > 1 && (
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-1.5">
                          Piste audio
                        </p>
                        <select
                          value={selectedAudio}
                          onChange={(e) => handleSelectAudio(Number(e.target.value))}
                          className="w-full rounded-lg bg-[#18202A] border border-white/10 text-sm text-white px-3 py-1.5"
                        >
                          {audioTracks.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {subtitleTracks.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-slate-400 mb-1.5">
                          Sous-titres
                        </p>
                        <select
                          value={selectedSubtitle}
                          onChange={(e) => handleSelectSubtitle(Number(e.target.value))}
                          className="w-full rounded-lg bg-[#18202A] border border-white/10 text-sm text-white px-3 py-1.5"
                        >
                          <option value={-1}>Désactivés</option>
                          {subtitleTracks.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={togglePip}
                className="hidden sm:flex p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                title="Image dans l'image"
                aria-label="Image dans l'image"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                className="p-2 rounded-lg text-slate-200 hover:bg-white/15 transition-colors cursor-pointer"
                title={isFullscreen ? 'Quitter le plein écran' : 'Plein écran (F)'}
                aria-label="Plein écran"
              >
                {isFullscreen ? (
                  <Minimize className="w-4 h-4" />
                ) : (
                  <Maximize className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Real-time playback strip & EPG details beneath stage */}
      <div className="px-5 sm:px-6 py-5 border-t border-white/8 bg-[#0C1016]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-white/8">
          <div className="flex items-center gap-3.5 min-w-0">
            <ChannelLogo name={channel.name} src={channel.logo} size="lg" />
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-white truncate">
                {channel.name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 mt-0.5">
                <span>{channel.group}</span>
                {channel.country && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{channel.country}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>Source : {channel.sourceName}</span>
              </div>
            </div>
          </div>

          {/* Live measured playback stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 lg:gap-6 shrink-0">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Routage</span>
              </div>
              <p className="text-sm font-medium text-white mt-0.5 tabular-nums">
                {activeRoute === 'proxy' ? 'Proxy Turbo' : 'Direct'}
              </p>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Tv className="w-3.5 h-3.5 text-slate-400" />
                <span>Résolution</span>
              </div>
              <p className="text-sm font-mono font-medium text-white mt-0.5 tabular-nums">
                {stats.resolution}
              </p>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Wifi className="w-3.5 h-3.5 text-slate-400" />
                <span>Débit mesuré</span>
              </div>
              <p className="text-sm font-mono font-medium text-white mt-0.5 tabular-nums">
                {stats.bandwidthMbps !== null ? `${stats.bandwidthMbps} Mbps` : '—'}
              </p>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Activity className="w-3.5 h-3.5 text-slate-400" />
                <span>Tampon</span>
              </div>
              <p className="text-sm font-mono font-medium text-white mt-0.5 tabular-nums">
                {stats.bufferedSeconds.toFixed(1)} s
              </p>
            </div>
          </div>
        </div>

        {/* EPG Now & Next summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-medium text-emerald-400">
                En cours de diffusion
              </span>
              {currentProgram && (
                <span className="text-xs font-mono text-slate-400 tabular-nums">
                  {formatHourMinute(currentProgram.start)} – {formatHourMinute(currentProgram.stop)} ·{' '}
                  {formatDurationMinutes(currentProgram.start, currentProgram.stop)}
                </span>
              )}
            </div>
            {currentProgram ? (
              <>
                <h3 className="text-base font-semibold text-white">
                  {currentProgram.title}
                </h3>
                {currentProgram.subtitle && (
                  <p className="text-xs text-slate-300 mt-0.5">{currentProgram.subtitle}</p>
                )}
                {currentProgram.description && (
                  <p className="text-sm text-slate-400 mt-2 leading-relaxed line-clamp-3">
                    {currentProgram.description}
                  </p>
                )}
                <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden mt-3">
                  <div
                    className="h-full bg-emerald-400"
                    style={{ width: `${programProgress}%` }}
                  />
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-400">
                Aucun programme EPG associé à cette chaîne pour le moment. Consultez le Guide TV pour parcourir la grille complète XMLTV France.
              </p>
            )}
          </div>

          <div className="md:border-l md:border-white/8 md:pl-6 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-medium text-slate-400">À suivre</span>
                {nextProgram && (
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    {formatHourMinute(nextProgram.start)} – {formatHourMinute(nextProgram.stop)}
                  </span>
                )}
              </div>
              {nextProgram ? (
                <>
                  <h3 className="text-base font-medium text-slate-100">
                    {nextProgram.title}
                  </h3>
                  {nextProgram.description && (
                    <p className="text-sm text-slate-400 mt-1.5 leading-relaxed line-clamp-2">
                      {nextProgram.description}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-500">
                  Programme suivant indisponible dans le flux EPG actuel.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <span className="text-xs text-slate-500">
                Raccourcis : Espace (lecture) · M (muet) · F (plein écran) · ↑/↓ (zapping)
              </span>
              <button
                type="button"
                onClick={onOpenGuide}
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Voir tout le Guide TV
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
