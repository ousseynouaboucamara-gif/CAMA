import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { Channel, EpgChannelMeta, EpgDataPayload, EpgProgram } from '../shared/types.ts';

function isSafeHttpUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return undefined;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .trim();
}

function extractAttr(line: string, attrName: string): string | undefined {
  const regex = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const match = line.match(regex);
  if (match && match[1]) return match[1].trim();
  const singleRegex = new RegExp(`${attrName}\\s*=\\s*'([^']*)'`, 'i');
  const singleMatch = line.match(singleRegex);
  if (singleMatch && singleMatch[1]) return singleMatch[1].trim();
  return undefined;
}

function inferQuality(name: string, group: string): string | undefined {
  const combined = `${name} ${group}`;
  if (/\b(4K|UHD|2160p)\b/i.test(combined)) return '4K';
  if (/\b(FHD|1080p|1080i)\b/i.test(combined)) return 'FHD';
  if (/\b(HD|720p)\b/i.test(combined)) return 'HD';
  if (/\b(SD|480p|360p)\b/i.test(combined)) return 'SD';
  return undefined;
}

function inferCountryFromSource(sourceId: string, group: string): string | undefined {
  if (sourceId === 'iptv-qa') return 'Qatar';
  if (sourceId === 'iptv-sa') return 'Arabie Saoudite';
  if (sourceId === 'iptv-ae') return 'Émirats Arabes Unis';
  if (sourceId === 'iptv-fra') return 'Francophonie';
  if (group && group.length <= 32) return undefined;
  return undefined;
}

export function cleanChannelName(raw: string): string {
  return raw
    .replace(/\s*\(\d{3,4}p\)\s*/gi, ' ')
    .replace(/\s*\[(?:Geo-blocked|Not 24\/7|HD|FHD|SD|4K)\]\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseM3uPlaylist(
  content: string,
  sourceId: string,
  sourceName: string,
  maxChannels = 12000
): Channel[] {
  const channels: Channel[] = [];
  const lines = content.split(/\r?\n/);

  let currentExtInf: string | null = null;
  let currentUserAgent: string | undefined;
  let currentReferrer: string | undefined;
  let currentGroupOverride: string | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    if (channels.length >= maxChannels) break;

    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      currentExtInf = line;
      currentUserAgent = undefined;
      currentReferrer = undefined;
      currentGroupOverride = undefined;
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      currentGroupOverride = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice(11).trim();
      if (opt.toLowerCase().startsWith('http-user-agent=')) {
        currentUserAgent = opt.slice(16).trim();
      } else if (opt.toLowerCase().startsWith('http-referrer=')) {
        currentReferrer = opt.slice(14).trim();
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    // Candidate stream URL
    const safeUrl = isSafeHttpUrl(line);
    if (!safeUrl || !currentExtInf) {
      currentExtInf = null;
      continue;
    }

    const commaIndex = currentExtInf.lastIndexOf(',');
    const rawDisplayName = commaIndex >= 0 ? currentExtInf.slice(commaIndex + 1).trim() : '';
    const tvgName = extractAttr(currentExtInf, 'tvg-name');
    const tvgId = extractAttr(currentExtInf, 'tvg-id');
    const logo = isSafeHttpUrl(extractAttr(currentExtInf, 'tvg-logo'));
    const group =
      extractAttr(currentExtInf, 'group-title') ||
      currentGroupOverride ||
      sourceName ||
      'Général';
    const tvgCountry =
      extractAttr(currentExtInf, 'tvg-country') || inferCountryFromSource(sourceId, group);
    const tvgLanguage = extractAttr(currentExtInf, 'tvg-language');

    const name = cleanChannelName(rawDisplayName || tvgName || 'Chaîne sans nom');
    if (!name) {
      currentExtInf = null;
      continue;
    }

    const quality = inferQuality(rawDisplayName || name, group);
    const hash = crypto
      .createHash('sha1')
      .update(`${sourceId}|${safeUrl}`)
      .digest('hex')
      .slice(0, 12);

    channels.push({
      id: `ch_${hash}`,
      name,
      url: safeUrl,
      logo,
      group: group.split(';')[0].trim() || 'Général',
      country: tvgCountry,
      language: tvgLanguage,
      tvgId: tvgId || undefined,
      tvgName: tvgName || undefined,
      quality,
      sourceId,
      sourceName,
      userAgent: currentUserAgent,
      referrer: currentReferrer,
    });

    currentExtInf = null;
    currentUserAgent = undefined;
    currentReferrer = undefined;
    currentGroupOverride = undefined;
  }

  return channels;
}

/**
 * Rewrites HLS (.m3u8) manifest lines so every sub-playlist, key, init map, and media segment
 * passes through our keep-alive anti-cut proxy without CORS failures.
 */
export function rewriteHlsManifest(
  manifestText: string,
  baseUrl: string,
  proxyEndpoint: string,
  uaPreset: string,
  customReferrer?: string,
  customUa?: string
): string {
  const buildProxyUrl = (target: string): string => {
    let resolved: string;
    try {
      resolved = new URL(target.trim(), baseUrl).href;
    } catch {
      return target;
    }
    if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) {
      return target;
    }
    const params = new URLSearchParams();
    params.set('url', resolved);
    if (uaPreset) params.set('ua', uaPreset);
    if (customReferrer) params.set('ref', customReferrer);
    if (customUa) params.set('cua', customUa);
    return `${proxyEndpoint}?${params.toString()}`;
  };

  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." attributes inside tags like #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA
        if (/URI="/i.test(line)) {
          return line.replace(/URI="([^"]+)"/gi, (_, uriVal: string) => {
            return `URI="${buildProxyUrl(uriVal)}"`;
          });
        }
        return line;
      }

      return buildProxyUrl(trimmed);
    })
    .join('\n');
}

/**
 * Parses XMLTV datetime format e.g. "20261229183000 +0100" or "20261229183000"
 */
function parseXmltvDate(raw: string): number {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}|Z))?/
  );
  if (!match) return 0;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const tz = match[7];

  let utcMs = Date.UTC(year, month, day, hour, minute, second);
  if (tz && tz !== 'Z') {
    const sign = tz.startsWith('-') ? -1 : 1;
    const tzHours = Number(tz.slice(1, 3));
    const tzMinutes = Number(tz.slice(3, 5));
    const offsetMs = sign * (tzHours * 60 + tzMinutes) * 60 * 1000;
    utcMs -= offsetMs;
  }
  return utcMs;
}

function getTagText(block: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(re);
  if (!match || !match[1]) return undefined;
  const decoded = decodeXmlEntities(match[1]);
  return decoded || undefined;
}

function getTagAttr(block: string, tagName: string, attrName: string): string | undefined {
  const re = new RegExp(`<${tagName}\\s+[^>]*${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const match = block.match(re);
  if (!match || !match[1]) return undefined;
  return decodeXmlEntities(match[1]) || undefined;
}

/**
 * Parses gzipped or plain XMLTV buffer into a compact window of TV guide data.
 */
export async function parseXmltvBuffer(
  rawBuffer: Buffer,
  sourceUrl: string
): Promise<EpgDataPayload> {
  let xmlText: string;
  const isGzip =
    (rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b) ||
    sourceUrl.toLowerCase().endsWith('.gz');

  if (isGzip) {
    xmlText = await new Promise<string>((resolve, reject) => {
      zlib.gunzip(rawBuffer, (err, result) => {
        if (err) reject(new Error('Impossible de décompresser le guide XMLTV'));
        else resolve(result.toString('utf8'));
      });
    });
  } else {
    xmlText = rawBuffer.toString('utf8');
  }

  const channels: Record<string, EpgChannelMeta> = {};
  const programsByChannel: Record<string, EpgProgram[]> = {};

  const now = Date.now();
  const minWindow = now - 6 * 60 * 60 * 1000; // 6 hours back
  const maxWindow = now + 30 * 60 * 60 * 1000; // 30 hours ahead

  // Extract <channel> elements
  const channelRegex = /<channel\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let chMatch: RegExpExecArray | null;
  while ((chMatch = channelRegex.exec(xmlText)) !== null) {
    const id = decodeXmlEntities(chMatch[1]);
    const body = chMatch[2];
    const displayNames: string[] = [];
    const nameRegex = /<display-name(?:\s[^>]*)?>([\s\S]*?)<\/display-name>/gi;
    let nMatch: RegExpExecArray | null;
    while ((nMatch = nameRegex.exec(body)) !== null) {
      const val = decodeXmlEntities(nMatch[1]);
      if (val && !displayNames.includes(val)) displayNames.push(val);
    }
    const icon = isSafeHttpUrl(getTagAttr(body, 'icon', 'src'));
    channels[id] = { id, displayNames, icon };
  }

  // Extract <programme> elements within time window
  const progRegex = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi;
  let pMatch: RegExpExecArray | null;
  let totalPrograms = 0;
  const maxPrograms = 18000;

  while ((pMatch = progRegex.exec(xmlText)) !== null && totalPrograms < maxPrograms) {
    const attrs = pMatch[1];
    const body = pMatch[2];

    const startRaw = attrs.match(/start="([^"]+)"/i)?.[1];
    const stopRaw = attrs.match(/stop="([^"]+)"/i)?.[1];
    const channelRaw = attrs.match(/channel="([^"]+)"/i)?.[1];
    if (!startRaw || !stopRaw || !channelRaw) continue;

    const start = parseXmltvDate(startRaw);
    const stop = parseXmltvDate(stopRaw);
    if (!start || !stop || stop < minWindow || start > maxWindow) continue;

    const channelId = decodeXmlEntities(channelRaw);
    const title = getTagText(body, 'title');
    if (!title) continue;

    const subtitle = getTagText(body, 'sub-title');
    const description = getTagText(body, 'desc');
    const category = getTagText(body, 'category');
    const icon = isSafeHttpUrl(getTagAttr(body, 'icon', 'src'));

    if (!programsByChannel[channelId]) {
      programsByChannel[channelId] = [];
    }

    programsByChannel[channelId].push({
      id: `${channelId}_${start}`,
      channelId,
      title,
      subtitle,
      description: description ? description.slice(0, 600) : undefined,
      category,
      start,
      stop,
      icon,
    });
    totalPrograms += 1;
  }

  // Sort each channel's programs chronologically
  for (const list of Object.values(programsByChannel)) {
    list.sort((a, b) => a.start - b.start);
  }

  return {
    updatedAt: Date.now(),
    sourceUrls: [sourceUrl],
    totalChannels: Object.keys(channels).length,
    totalPrograms,
    channels,
    programsByChannel,
  };
}
