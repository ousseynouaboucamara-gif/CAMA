import type { Channel, EpgDataPayload, EpgProgram } from '../../shared/types.ts';

export function isSafeDisplayUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return undefined;
}

export function normalizeChannelKey(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(hd|fhd|uhd|4k|sd|tv|fr|france|plus|live|direct|raw|backup|1080p|720p|480p)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

export interface EpgIndex {
  byId: Map<string, string>;
  byNormalizedName: Map<string, string>;
  byExactLower: Map<string, string>;
}

export function buildEpgIndex(epg: EpgDataPayload | null): EpgIndex {
  const byId = new Map<string, string>();
  const byNormalizedName = new Map<string, string>();
  const byExactLower = new Map<string, string>();

  if (!epg) return { byId, byNormalizedName, byExactLower };

  for (const [id, meta] of Object.entries(epg.channels)) {
    byId.set(id.toLowerCase(), id);
    const idNorm = normalizeChannelKey(id.split('@')[0].split('.')[0]);
    if (idNorm && !byNormalizedName.has(idNorm)) {
      byNormalizedName.set(idNorm, id);
    }

    for (const dName of meta.displayNames) {
      const lower = dName.toLowerCase().trim();
      if (lower && !byExactLower.has(lower)) {
        byExactLower.set(lower, id);
      }
      const norm = normalizeChannelKey(dName);
      if (norm && !byNormalizedName.has(norm)) {
        byNormalizedName.set(norm, id);
      }
    }
  }

  return { byId, byNormalizedName, byExactLower };
}

export function resolveEpgChannelId(
  channel: Channel,
  index: EpgIndex
): string | null {
  if (channel.tvgId) {
    const exact = index.byId.get(channel.tvgId.toLowerCase());
    if (exact) return exact;
    const base = channel.tvgId.split('@')[0].toLowerCase();
    for (const [k, v] of index.byId.entries()) {
      if (k.startsWith(base)) return v;
    }
  }

  const lowerName = channel.name.toLowerCase().trim();
  const exactName = index.byExactLower.get(lowerName);
  if (exactName) return exactName;

  if (channel.tvgName) {
    const exactTvgName = index.byExactLower.get(channel.tvgName.toLowerCase().trim());
    if (exactTvgName) return exactTvgName;
  }

  const norm = normalizeChannelKey(channel.name);
  if (norm && norm.length >= 2) {
    const hit = index.byNormalizedName.get(norm);
    if (hit) return hit;
  }

  return null;
}

export function getNowAndNext(
  epg: EpgDataPayload | null,
  epgChannelId: string | null,
  nowMs = Date.now()
): { current: EpgProgram | null; next: EpgProgram | null; progress: number } {
  if (!epg || !epgChannelId) {
    return { current: null, next: null, progress: 0 };
  }
  const programs = epg.programsByChannel[epgChannelId];
  if (!programs || programs.length === 0) {
    return { current: null, next: null, progress: 0 };
  }

  let currentIndex = -1;
  for (let i = 0; i < programs.length; i += 1) {
    if (programs[i].start <= nowMs && programs[i].stop > nowMs) {
      currentIndex = i;
      break;
    }
    if (programs[i].start > nowMs) {
      return { current: null, next: programs[i], progress: 0 };
    }
  }

  if (currentIndex === -1) {
    return { current: null, next: null, progress: 0 };
  }

  const current = programs[currentIndex];
  const next = programs[currentIndex + 1] ?? null;
  const total = Math.max(1, current.stop - current.start);
  const progress = Math.min(100, Math.max(0, ((nowMs - current.start) / total) * 100));

  return { current, next, progress };
}

export function formatHourMinute(timestampMs: number): string {
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs));
}

export function formatDurationMinutes(startMs: number, stopMs: number): string {
  const mins = Math.max(1, Math.round((stopMs - startMs) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${h} h` : `${h} h ${String(rem).padStart(2, '0')}`;
}

export function formatRelativeDate(timestampMs: number): string {
  const now = new Date();
  const d = new Date(timestampMs);
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return "Aujourd'hui";
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate()
  ) {
    return 'Demain';
  }
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(d);
}
