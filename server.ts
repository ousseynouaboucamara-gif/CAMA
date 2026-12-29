import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SOURCES,
  type Channel,
  type EpgDataPayload,
  type PlaylistSource,
  type UserAgentPreset,
} from './shared/types.ts';
import {
  getUserAgent,
  readResponseBuffer,
  requestWithRedirects,
  sanitizeHeaderValue,
} from './server/security.ts';
import {
  parseM3uPlaylist,
  parseXmltvBuffer,
  rewriteHlsManifest,
} from './server/parsers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '15mb' }));

// In-memory TTL caches for instant channel switching & reduced upstream load
interface CachedPlaylist {
  channels: Channel[];
  fetchedAt: number;
  latencyMs: number;
}

const playlistCache = new Map<string, CachedPlaylist>();
const PLAYLIST_TTL_MS = 15 * 60 * 1000; // 15 minutes

const epgCache = new Map<string, { payload: EpgDataPayload; fetchedAt: number }>();
const EPG_TTL_MS = 45 * 60 * 1000; // 45 minutes

// Small hot cache for HLS manifests (short TTL for live playlists)
const manifestCache = new Map<string, { body: string; contentType: string; expiresAt: number }>();
const MANIFEST_TTL_MS = 2000;

async function fetchPlaylistSource(
  source: PlaylistSource,
  forceRefresh = false
): Promise<{ channels: Channel[]; latencyMs: number; fromCache: boolean }> {
  const cached = playlistCache.get(source.url);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < PLAYLIST_TTL_MS) {
    return {
      channels: cached.channels,
      latencyMs: cached.latencyMs,
      fromCache: true,
    };
  }

  const startedAt = Date.now();
  const res = await requestWithRedirects(source.url, {
    timeoutMs: 22000,
    headers: {
      'User-Agent': getUserAgent('vlc'),
      Accept: '*/*',
    },
  });

  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.stream.resume();
    throw new Error(`Le serveur distant a répondu HTTP ${res.statusCode}`);
  }

  const buffer = await readResponseBuffer(res, 25 * 1024 * 1024); // 25 MB max per playlist
  const text = buffer.toString('utf8');

  // Cap individual giant index playlists sensibly so browser remains ultra-responsive
  const isMassiveIndex =
    source.url.includes('index.country.m3u') ||
    source.url.includes('index.category.m3u') ||
    source.url.includes('index.language.m3u');

  const channels = parseM3uPlaylist(
    text,
    source.id,
    source.name,
    isMassiveIndex ? 3500 : 8000
  );

  const latencyMs = Date.now() - startedAt;
  playlistCache.set(source.url, {
    channels,
    fetchedAt: Date.now(),
    latencyMs,
  });

  return { channels, latencyMs, fromCache: false };
}

async function fetchEpgSource(
  url: string,
  forceRefresh = false
): Promise<EpgDataPayload> {
  const cached = epgCache.get(url);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < EPG_TTL_MS) {
    return cached.payload;
  }

  const res = await requestWithRedirects(url, {
    timeoutMs: 30000,
    headers: {
      'User-Agent': getUserAgent('browser'),
      Accept: 'application/gzip, application/xml, text/xml, */*',
    },
  });

  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.stream.resume();
    throw new Error(`Erreur EPG HTTP ${res.statusCode}`);
  }

  const rawBuffer = await readResponseBuffer(res, 35 * 1024 * 1024);
  const payload = await parseXmltvBuffer(rawBuffer, url);
  epgCache.set(url, { payload, fetchedAt: Date.now() });
  return payload;
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    cachedPlaylists: playlistCache.size,
    cachedEpg: epgCache.size,
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

// Fetch one playlist source by URL/meta
app.post('/api/playlists/fetch', async (req, res) => {
  try {
    const { source, force } = req.body as { source?: PlaylistSource; force?: boolean };
    if (!source || typeof source.url !== 'string' || !source.url.trim()) {
      res.status(400).json({ error: 'Source playlist invalide.' });
      return;
    }

    const cleanSource: PlaylistSource = {
      id: typeof source.id === 'string' && source.id.trim() ? source.id.trim() : `src_${Date.now()}`,
      name: typeof source.name === 'string' && source.name.trim() ? source.name.trim() : 'Playlist M3U',
      url: source.url.trim(),
      kind: 'm3u',
      regionLabel: typeof source.regionLabel === 'string' ? source.regionLabel : 'Personnalisée',
      enabled: true,
      isDefault: Boolean(source.isDefault),
    };

    const result = await fetchPlaylistSource(cleanSource, Boolean(force));
    res.json({
      sourceId: cleanSource.id,
      channelCount: result.channels.length,
      latencyMs: result.latencyMs,
      fromCache: result.fromCache,
      updatedAt: Date.now(),
      channels: result.channels,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur lors du chargement de la playlist.';
    res.status(502).json({ error: message });
  }
});

// Load multiple playlists in parallel with deduplication
app.post('/api/playlists/load-all', async (req, res) => {
  try {
    const { sources, force } = req.body as { sources?: PlaylistSource[]; force?: boolean };
    const targetSources = Array.isArray(sources)
      ? sources.filter((s) => s && s.kind === 'm3u' && s.enabled && typeof s.url === 'string')
      : DEFAULT_SOURCES.filter((s) => s.kind === 'm3u' && s.enabled);

    const results = await Promise.allSettled(
      targetSources.map(async (src) => {
        const fetched = await fetchPlaylistSource(src, Boolean(force));
        return { source: src, ...fetched };
      })
    );

    const seenUrls = new Set<string>();
    const mergedChannels: Channel[] = [];
    const stats: Array<{
      id: string;
      channelCount: number;
      latencyMs?: number;
      lastUpdated: number;
      error?: string;
    }> = [];

    // Prioritize curated/French/Sport/Regional playlists before massive global indexes
    const sortedResults = results.map((r, idx) => ({ r, idx, src: targetSources[idx] }));
    sortedResults.sort((a, b) => {
      const aMassive = a.src.url.includes('index.') ? 1 : 0;
      const bMassive = b.src.url.includes('index.') ? 1 : 0;
      return aMassive - bMassive;
    });

    for (const item of sortedResults) {
      if (item.r.status === 'fulfilled') {
        const { source, channels, latencyMs } = item.r.value;
        let uniqueAdded = 0;
        for (const ch of channels) {
          if (!seenUrls.has(ch.url)) {
            seenUrls.add(ch.url);
            mergedChannels.push(ch);
            uniqueAdded += 1;
          }
        }
        stats.push({
          id: source.id,
          channelCount: channels.length,
          latencyMs,
          lastUpdated: Date.now(),
        });
        void uniqueAdded;
      } else {
        const reason =
          item.r.reason instanceof Error
            ? item.r.reason.message
            : 'Source temporairement inaccessible';
        stats.push({
          id: item.src.id,
          channelCount: 0,
          lastUpdated: Date.now(),
          error: reason,
        });
      }
    }

    res.json({
      totalChannels: mergedChannels.length,
      channels: mergedChannels,
      sourceStats: stats,
      updatedAt: Date.now(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur serveur lors de la synchronisation.';
    res.status(500).json({ error: message });
  }
});

// Parse local uploaded or pasted M3U/M3U8 file content
app.post('/api/playlists/parse', (req, res) => {
  try {
    const { content, sourceId, sourceName } = req.body as {
      content?: string;
      sourceId?: string;
      sourceName?: string;
    };
    if (typeof content !== 'string' || !content.trim()) {
      res.status(400).json({ error: 'Contenu M3U vide.' });
      return;
    }
    const id = typeof sourceId === 'string' && sourceId.trim() ? sourceId.trim() : `local_${Date.now()}`;
    const name = typeof sourceName === 'string' && sourceName.trim() ? sourceName.trim() : 'Playlist Locale';
    const channels = parseM3uPlaylist(content, id, name, 10000);
    res.json({
      sourceId: id,
      channelCount: channels.length,
      channels,
    });
  } catch {
    res.status(400).json({ error: 'Impossible d’analyser ce fichier M3U.' });
  }
});

// Fetch & merge EPG XMLTV guides
app.post('/api/epg', async (req, res) => {
  try {
    const { urls, force } = req.body as { urls?: string[]; force?: boolean };
    const epgUrls =
      Array.isArray(urls) && urls.length > 0
        ? urls.filter((u) => typeof u === 'string' && u.trim())
        : DEFAULT_SOURCES.filter((s) => s.kind === 'epg' && s.enabled).map((s) => s.url);

    const results = await Promise.allSettled(
      epgUrls.map((u) => fetchEpgSource(u.trim(), Boolean(force)))
    );

    const mergedChannels: EpgDataPayload['channels'] = {};
    const mergedPrograms: EpgDataPayload['programsByChannel'] = {};
    const loadedUrls: string[] = [];
    const errors: string[] = [];
    let totalPrograms = 0;

    for (let i = 0; i < results.length; i += 1) {
      const r = results[i];
      if (r.status === 'fulfilled') {
        loadedUrls.push(epgUrls[i]);
        Object.assign(mergedChannels, r.value.channels);
        for (const [chId, progs] of Object.entries(r.value.programsByChannel)) {
          if (!mergedPrograms[chId]) {
            mergedPrograms[chId] = progs;
          } else {
            mergedPrograms[chId] = [...mergedPrograms[chId], ...progs].sort(
              (a, b) => a.start - b.start
            );
          }
          totalPrograms += progs.length;
        }
      } else {
        errors.push(
          `${epgUrls[i]}: ${r.reason instanceof Error ? r.reason.message : 'Échec'}`
        );
      }
    }

    res.json({
      updatedAt: Date.now(),
      sourceUrls: loadedUrls,
      totalChannels: Object.keys(mergedChannels).length,
      totalPrograms,
      channels: mergedChannels,
      programsByChannel: mergedPrograms,
      errors,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur lors du chargement du guide EPG.';
    res.status(502).json({ error: message });
  }
});

// Clear server caches
app.post('/api/cache/clear', (_req, res) => {
  playlistCache.clear();
  epgCache.clear();
  manifestCache.clear();
  res.json({ ok: true, message: 'Cache vidé avec succès.' });
});

// High-performance anti-cut HLS/MPEG-TS streaming proxy
app.get('/api/proxy/stream', async (req, res) => {
  const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const uaPreset = (
    typeof req.query.ua === 'string' ? req.query.ua : 'vlc'
  ) as UserAgentPreset;
  const customUa = sanitizeHeaderValue(req.query.cua);
  const customRef = sanitizeHeaderValue(req.query.ref);

  if (!targetUrl) {
    res.status(400).json({ error: 'Paramètre url manquant.' });
    return;
  }

  // Check ultra-short manifest cache to absorb rapid zapping retries
  const cacheKey = `${targetUrl}|${uaPreset}|${customRef || ''}|${customUa || ''}`;
  const isLikelyManifest = /\.m3u8(\?|$)/i.test(targetUrl);
  if (isLikelyManifest) {
    const hit = manifestCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      res.setHeader('Content-Type', hit.contentType);
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Proxy-Cache', 'HIT');
      res.send(hit.body);
      return;
    }
  }

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': customUa || getUserAgent(uaPreset),
    Accept: '*/*',
    'Accept-Encoding': 'identity',
  };

  if (customRef) {
    upstreamHeaders.Referer = customRef;
    try {
      upstreamHeaders.Origin = new URL(customRef).origin;
    } catch {
      // Ignore malformed optional referrer origin
    }
  }

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string') {
    upstreamHeaders.Range = rangeHeader;
  }

  // Abort upstream cleanly if viewer changes channel or disconnects
  let aborted = false;
  req.on('close', () => {
    aborted = true;
  });

  // Perform up to 2 automatic retries on transient upstream failures
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (aborted) return;
    try {
      const upstream = await requestWithRedirects(targetUrl, {
        timeoutMs: 14000,
        headers: upstreamHeaders,
      });

      if (aborted) {
        upstream.stream.destroy();
        return;
      }

      if (upstream.statusCode >= 500 && attempt === 0) {
        upstream.stream.resume();
        continue;
      }

      if (upstream.statusCode < 200 || upstream.statusCode >= 400) {
        upstream.stream.resume();
        res.status(upstream.statusCode || 502).json({
          error: `Flux indisponible (HTTP ${upstream.statusCode || 502})`,
        });
        return;
      }

      const contentType = String(upstream.headers['content-type'] || '').toLowerCase();
      const looksLikeM3u8 =
        contentType.includes('mpegurl') ||
        contentType.includes('vnd.apple.mpegurl') ||
        /\.m3u8(\?|$)/i.test(upstream.finalUrl) ||
        /\.m3u8(\?|$)/i.test(targetUrl);

      if (looksLikeM3u8) {
        const buffer = await readResponseBuffer(upstream, 4 * 1024 * 1024);
        const manifestText = buffer.toString('utf8');

        if (manifestText.trimStart().startsWith('#EXTM3U')) {
          const rewritten = rewriteHlsManifest(
            manifestText,
            upstream.finalUrl,
            '/api/proxy/stream',
            uaPreset,
            customRef,
            customUa
          );

          manifestCache.set(cacheKey, {
            body: rewritten,
            contentType: 'application/vnd.apple.mpegurl; charset=utf-8',
            expiresAt: Date.now() + MANIFEST_TTL_MS,
          });

          // Keep cache bounded
          if (manifestCache.size > 150) {
            const firstKey = manifestCache.keys().next().value;
            if (firstKey) manifestCache.delete(firstKey);
          }

          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('X-Proxy-Mode', 'turbo-hls');
          res.send(rewritten);
          return;
        }

        // Not actually an M3U8 text body; send raw buffer
        res.setHeader('Content-Type', contentType || 'application/octet-stream');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(buffer);
        return;
      }

      // Binary media segment (.ts, .m4s, .mp4, .aac, encryption key) — zero-copy pipe!
      res.status(upstream.statusCode);
      if (contentType) res.setHeader('Content-Type', contentType);
      if (upstream.headers['content-length']) {
        res.setHeader('Content-Length', upstream.headers['content-length']);
      }
      if (upstream.headers['content-range']) {
        res.setHeader('Content-Range', upstream.headers['content-range']);
      }
      if (upstream.headers['accept-ranges']) {
        res.setHeader('Accept-Ranges', upstream.headers['accept-ranges']);
      }
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Proxy-Mode', 'turbo-pipe');

      const onClientClose = () => {
        upstream.stream.destroy();
      };
      req.once('close', onClientClose);
      upstream.stream.once('end', () => {
        req.off('close', onClientClose);
      });
      upstream.stream.on('error', () => {
        req.off('close', onClientClose);
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });

      upstream.stream.pipe(res);
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Erreur proxy');
      if (attempt === 0 && !aborted) {
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
    }
  }

  if (!aborted && !res.headersSent) {
    res.status(502).json({ error: lastError?.message || 'Échec de connexion au flux.' });
  }
});

// Stream diagnostics test endpoint (measures real HTTP latency & availability)
app.post('/api/proxy/probe', async (req, res) => {
  try {
    const { url } = req.body as { url?: string };
    if (typeof url !== 'string' || !url.trim()) {
      res.status(400).json({ error: 'URL invalide.' });
      return;
    }
    const start = Date.now();
    const upstream = await requestWithRedirects(url.trim(), {
      method: 'GET',
      timeoutMs: 8000,
      headers: {
        'User-Agent': getUserAgent('vlc'),
      },
    });
    const latencyMs = Date.now() - start;
    const statusCode = upstream.statusCode;
    upstream.stream.destroy();

    res.json({
      ok: statusCode >= 200 && statusCode < 400,
      statusCode,
      latencyMs,
      contentType: String(upstream.headers['content-type'] || ''),
    });
  } catch (err) {
    res.json({
      ok: false,
      statusCode: 0,
      latencyMs: null,
      error: err instanceof Error ? err.message : 'Flux injoignable',
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IPTV Sunugal Pro prêt sur http://localhost:${PORT}`);
  });

  // Warm up key French & Sport sources quietly in the background on boot
  setTimeout(() => {
    const warmIds = new Set(['iptv-fra', 'iptv-sport', 'iptv-free-tv']);
    for (const src of DEFAULT_SOURCES) {
      if (src.kind === 'm3u' && warmIds.has(src.id)) {
        void fetchPlaylistSource(src).catch(() => {});
      }
    }
    const epg = DEFAULT_SOURCES.find((s) => s.kind === 'epg');
    if (epg) {
      void fetchEpgSource(epg.url).catch(() => {});
    }
  }, 1500);
}

void startServer();
