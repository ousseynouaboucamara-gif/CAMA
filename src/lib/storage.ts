import {
  DEFAULT_PROXY_SETTINGS,
  DEFAULT_SOURCES,
  type Channel,
  type EpgProgram,
  type PlaylistSource,
  type ProxySettings,
} from '../../shared/types.ts';

const KEYS = {
  sources: 'sunugal_pro_sources_v1',
  customChannels: 'sunugal_pro_custom_channels_v1',
  favorites: 'sunugal_pro_favorites_v1',
  history: 'sunugal_pro_history_v1',
  proxySettings: 'sunugal_pro_proxy_settings_v1',
  reminders: 'sunugal_pro_reminders_v1',
  lastChannelId: 'sunugal_pro_last_channel_v1',
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota issues silently
  }
}

export function loadSavedSources(): PlaylistSource[] {
  const saved = safeRead<PlaylistSource[] | null>(KEYS.sources, null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_SOURCES;
  }
  // Ensure all 11 default URLs remain present even after upgrades
  const existingUrls = new Set(saved.map((s) => s.url));
  const merged = [...saved];
  for (const def of DEFAULT_SOURCES) {
    if (!existingUrls.has(def.url)) {
      merged.push(def);
    }
  }
  return merged;
}

export function saveSources(sources: PlaylistSource[]): void {
  // Store lightweight metadata only
  const clean = sources.map(({ id, name, url, kind, regionLabel, enabled, isDefault }) => ({
    id,
    name,
    url,
    kind,
    regionLabel,
    enabled,
    isDefault,
  }));
  safeWrite(KEYS.sources, clean);
}

export function loadCustomChannels(): Channel[] {
  return safeRead<Channel[]>(KEYS.customChannels, []);
}

export function saveCustomChannels(channels: Channel[]): void {
  safeWrite(KEYS.customChannels, channels.slice(0, 2000));
}

export function loadFavorites(): Channel[] {
  return safeRead<Channel[]>(KEYS.favorites, []);
}

export function saveFavorites(favorites: Channel[]): void {
  safeWrite(KEYS.favorites, favorites);
}

export function loadHistory(): Channel[] {
  return safeRead<Channel[]>(KEYS.history, []);
}

export function saveHistory(history: Channel[]): void {
  safeWrite(KEYS.history, history.slice(0, 40));
}

export function loadProxySettings(): ProxySettings {
  const saved = safeRead<Partial<ProxySettings>>(KEYS.proxySettings, {});
  return { ...DEFAULT_PROXY_SETTINGS, ...saved };
}

export function saveProxySettings(settings: ProxySettings): void {
  safeWrite(KEYS.proxySettings, settings);
}

export interface ProgramReminder {
  program: EpgProgram;
  channelName: string;
  channelId: string;
}

export function loadReminders(): ProgramReminder[] {
  const items = safeRead<ProgramReminder[]>(KEYS.reminders, []);
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  return items.filter((item) => item.program.stop > cutoff);
}

export function saveReminders(reminders: ProgramReminder[]): void {
  safeWrite(KEYS.reminders, reminders);
}

export function loadLastChannelId(): string | null {
  return safeRead<string | null>(KEYS.lastChannelId, null);
}

export function saveLastChannelId(id: string): void {
  safeWrite(KEYS.lastChannelId, id);
}

export function exportChannelsToM3u(channels: Channel[], filename: string): void {
  const lines = ['#EXTM3U'];
  for (const ch of channels) {
    const attrs: string[] = [];
    if (ch.tvgId) attrs.push(`tvg-id="${ch.tvgId.replace(/"/g, '')}"`);
    if (ch.logo) attrs.push(`tvg-logo="${ch.logo.replace(/"/g, '')}"`);
    if (ch.group) attrs.push(`group-title="${ch.group.replace(/"/g, '')}"`);
    lines.push(`#EXTINF:-1 ${attrs.join(' ')},${ch.name}`);
    if (ch.userAgent) lines.push(`#EXTVLCOPT:http-user-agent=${ch.userAgent}`);
    if (ch.referrer) lines.push(`#EXTVLCOPT:http-referrer=${ch.referrer}`);
    lines.push(ch.url);
  }
  const blob = new Blob([lines.join('\n')], { type: 'audio/x-mpegurl;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
