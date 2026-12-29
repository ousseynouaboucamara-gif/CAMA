import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import type { UserAgentPreset } from '../shared/types.ts';

// Shared keep-alive HTTP/HTTPS agents to reduce TLS handshakes and boost IPTV throughput
export const httpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 128,
  maxFreeSockets: 32,
  timeout: 25000,
});

export const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 128,
  maxFreeSockets: 32,
  timeout: 25000,
  rejectUnauthorized: true,
});

export function getUserAgent(preset: UserAgentPreset = 'vlc'): string {
  switch (preset) {
    case 'smarttv':
      return 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/5.0 Chrome/85.0.4183.93 TV Safari/537.36';
    case 'browser':
      return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    case 'vlc':
    default:
      return 'VLC/3.0.21 LibVLC/3.0.21';
  }
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) {
      return isPrivateOrReservedIp(v4);
    }
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true; // fc00::/7 unique local
    }
    if (normalized.startsWith('ff')) {
      return true; // multicast
    }
    return false;
  }

  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

// Cache DNS validation briefly to keep HLS segment proxying ultra-fast
const safeHostCache = new Map<string, { ok: boolean; expiresAt: number }>();
const DNS_CACHE_TTL_MS = 5 * 60 * 1000;

export async function validateSafeExternalUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 4096) {
    throw new Error('URL invalide');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Format URL invalide');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocole non autorisé (HTTP/HTTPS uniquement)');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost') || hostname.endsWith('.internal')) {
    throw new Error('Hôte interdit');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Adresse réseau privée interdite');
    }
    return parsed;
  }

  const cached = safeHostCache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) {
    if (!cached.ok) {
      throw new Error('Adresse réseau privée interdite');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!records.length) {
      throw new Error('Domaine introuvable');
    }
    const hasBlocked = records.some((r) => isPrivateOrReservedIp(r.address));
    safeHostCache.set(hostname, { ok: !hasBlocked, expiresAt: Date.now() + DNS_CACHE_TTL_MS });
    if (hasBlocked) {
      throw new Error('Adresse réseau privée interdite');
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'Adresse réseau privée interdite') {
      throw err;
    }
    throw new Error('Impossible de résoudre le nom de domaine');
  }

  return parsed;
}

export function sanitizeHeaderValue(value: unknown, maxLen = 512): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\r\n\0]/g, '').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLen);
}

export interface ProxyFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
}

export interface ProxyHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  finalUrl: string;
  stream: http.IncomingMessage;
}

export function requestWithRedirects(
  initialUrl: string,
  options: ProxyFetchOptions = {}
): Promise<ProxyHttpResponse> {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 15000,
    maxRedirects = 5,
  } = options;

  return new Promise((resolve, reject) => {
    let hops = 0;

    const perform = async (currentUrl: string) => {
      let parsed: URL;
      try {
        parsed = await validateSafeExternalUrl(currentUrl);
      } catch (err) {
        reject(err);
        return;
      }

      const client = parsed.protocol === 'https:' ? https : http;
      const agent = parsed.protocol === 'https:' ? httpsAgent : httpAgent;

      const req = client.request(
        parsed,
        {
          method,
          agent,
          timeout: timeoutMs,
          headers: {
            Accept: '*/*',
            Connection: 'keep-alive',
            ...headers,
            Host: parsed.host,
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const location = res.headers.location;
          if ([301, 302, 303, 307, 308].includes(status) && location) {
            res.resume();
            if (hops >= maxRedirects) {
              reject(new Error('Trop de redirections'));
              return;
            }
            hops += 1;
            let nextUrl: string;
            try {
              nextUrl = new URL(location, parsed.href).href;
            } catch {
              reject(new Error('Redirection invalide'));
              return;
            }
            void perform(nextUrl);
            return;
          }

          resolve({
            statusCode: status,
            headers: res.headers,
            finalUrl: parsed.href,
            stream: res,
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('Délai de connexion dépassé'));
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.end();
    };

    void perform(initialUrl);
  });
}

export async function readResponseBuffer(
  res: ProxyHttpResponse,
  maxBytes: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      res.stream.destroy();
      reject(err);
    };

    res.stream.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        fail(new Error('Réponse trop volumineuse'));
        return;
      }
      chunks.push(chunk);
    });

    res.stream.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    res.stream.on('error', (err) => fail(err));
  });
}
