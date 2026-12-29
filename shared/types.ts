export type SourceKind = 'm3u' | 'epg';

export type BufferProfile = 'standard' | 'balanced' | 'turbo';

export type UserAgentPreset = 'vlc' | 'smarttv' | 'browser';

export interface PlaylistSource {
  id: string;
  name: string;
  url: string;
  kind: SourceKind;
  regionLabel: string;
  enabled: boolean;
  isDefault: boolean;
  channelCount?: number;
  lastUpdated?: number;
  latencyMs?: number;
  error?: string;
}

export interface Channel {
  id: string;
  name: string;
  url: string;
  logo?: string;
  group: string;
  country?: string;
  language?: string;
  tvgId?: string;
  tvgName?: string;
  quality?: string;
  sourceId: string;
  sourceName: string;
  userAgent?: string;
  referrer?: string;
}

export interface EpgProgram {
  id: string;
  channelId: string;
  title: string;
  subtitle?: string;
  description?: string;
  category?: string;
  start: number; // Unix timestamp ms
  stop: number;  // Unix timestamp ms
  icon?: string;
}

export interface EpgChannelMeta {
  id: string;
  displayNames: string[];
  icon?: string;
}

export interface EpgDataPayload {
  updatedAt: number;
  sourceUrls: string[];
  totalChannels: number;
  totalPrograms: number;
  channels: Record<string, EpgChannelMeta>;
  programsByChannel: Record<string, EpgProgram[]>;
}

export interface ProxySettings {
  autoProxy: boolean;
  autoFailover: boolean;
  bufferProfile: BufferProfile;
  maxRetries: number;
  userAgentPreset: UserAgentPreset;
  prefetchSegments: boolean;
}

export interface PlaybackStats {
  mode: 'proxy' | 'direct';
  resolution: string;
  fps: number | null;
  bandwidthMbps: number | null;
  bufferedSeconds: number;
  droppedFrames: number;
  latencyMs: number | null;
  codec: string;
  isBuffering: boolean;
  retries: number;
}

export const DEFAULT_SOURCES: PlaylistSource[] = [
  {
    id: 'iptv-fra',
    name: 'Chaînes Francophones',
    url: 'https://iptv-org.github.io/iptv/languages/fra.m3u',
    kind: 'm3u',
    regionLabel: 'France & Francophonie',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-sport',
    name: 'Sport Direct',
    url: 'https://iptv-org.github.io/iptv/categories/sport.m3u',
    kind: 'm3u',
    regionLabel: 'Sport',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-sports',
    name: 'Sports International',
    url: 'https://iptv-org.github.io/iptv/categories/sports.m3u',
    kind: 'm3u',
    regionLabel: 'Sport',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-free-tv',
    name: 'Free-TV International',
    url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
    kind: 'm3u',
    regionLabel: 'Sélection Mondiale',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-qa',
    name: 'Qatar TV',
    url: 'https://iptv-org.github.io/iptv/countries/qa.m3u',
    kind: 'm3u',
    regionLabel: 'Qatar',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-sa',
    name: 'Arabie Saoudite TV',
    url: 'https://iptv-org.github.io/iptv/countries/sa.m3u',
    kind: 'm3u',
    regionLabel: 'Arabie Saoudite',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-ae',
    name: 'Émirats Arabes Unis TV',
    url: 'https://iptv-org.github.io/iptv/countries/ae.m3u',
    kind: 'm3u',
    regionLabel: 'Émirats',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-country-index',
    name: 'Index Mondial par Pays',
    url: 'https://iptv-org.github.io/iptv/index.country.m3u',
    kind: 'm3u',
    regionLabel: 'Monde entier',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-category-index',
    name: 'Index Mondial par Catégorie',
    url: 'https://iptv-org.github.io/iptv/index.category.m3u',
    kind: 'm3u',
    regionLabel: 'Toutes catégories',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'iptv-language-index',
    name: 'Index Mondial par Langue',
    url: 'https://iptv-org.github.io/iptv/index.language.m3u',
    kind: 'm3u',
    regionLabel: 'Toutes langues',
    enabled: true,
    isDefault: true,
  },
  {
    id: 'epg-xmltv-fr',
    name: 'Guide TV XMLTV France',
    url: 'https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz',
    kind: 'epg',
    regionLabel: 'EPG Français',
    enabled: true,
    isDefault: true,
  },
];

export const DEFAULT_PROXY_SETTINGS: ProxySettings = {
  autoProxy: true,
  autoFailover: true,
  bufferProfile: 'turbo',
  maxRetries: 6,
  userAgentPreset: 'vlc',
  prefetchSegments: true,
};
