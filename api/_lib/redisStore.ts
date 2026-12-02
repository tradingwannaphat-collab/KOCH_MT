import Redis from 'ioredis';
import zlib from 'zlib';

export type CollectionKey =
  | 'tickets'
  | 'machines'
  | 'inspections'
  | 'bomItems'
  | 'spareParts'
  | 'stockTransactions'
  | 'pmPlans'
  | 'pdmReadings';

const KEY_PREFIX = 'koch:mt:v1:';
const GZIP_PREFIX = 'gz:';
const GZIP_THRESHOLD_BYTES = 24 * 1024; // Compress payloads > 24KB to stay well within 30MB Free Redis tier

// Reuse connection across warm Serverless invocations
let redisClient: Redis | null = null;
const memoryFallback = new Map<string, string>();

function getRedisUrl(): string | null {
  const url = process.env.REDIS_URL || process.env.KV_URL || '';
  return url.trim() || null;
}

function getRestConfig(): { url: string; token: string } | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (url && token) return { url: url.replace(/\/+$/, ''), token };
  return null;
}

export function isRedisConfigured(): boolean {
  return Boolean(getRedisUrl() || getRestConfig());
}

function getClient(): Redis | null {
  const url = getRedisUrl();
  if (!url) return null;
  if (!redisClient) {
    const useTls = url.startsWith('rediss://');
    redisClient = new Redis(url, {
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      enableOfflineQueue: true,
      lazyConnect: false,
      ...(useTls ? { tls: { rejectUnauthorized: false } } : {})
    });
    redisClient.on('error', (err) => {
      console.warn('[KOCH Redis] connection warning:', err.message);
    });
  }
  return redisClient;
}

function encodeValue(value: unknown): string {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, 'utf8') > GZIP_THRESHOLD_BYTES) {
    const compressed = zlib.gzipSync(Buffer.from(json, 'utf8'));
    return GZIP_PREFIX + compressed.toString('base64');
  }
  return json;
}

function decodeValue<T>(raw: string): T {
  if (raw.startsWith(GZIP_PREFIX)) {
    const buf = Buffer.from(raw.slice(GZIP_PREFIX.length), 'base64');
    const json = zlib.gunzipSync(buf).toString('utf8');
    return JSON.parse(json) as T;
  }
  return JSON.parse(raw) as T;
}

async function rawGet(fullKey: string): Promise<string | null> {
  // 1. Native Redis (REDIS_URL / Vercel Redis Marketplace)
  const client = getClient();
  if (client) {
    try {
      const val = await client.get(fullKey);
      if (val !== null) return val;
      return null;
    } catch (err: any) {
      console.warn(`[KOCH Redis] GET ${fullKey} failed:`, err?.message);
    }
  }

  // 2. Upstash / Vercel KV REST fallback
  const rest = getRestConfig();
  if (rest) {
    try {
      const res = await fetch(`${rest.url}/get/${encodeURIComponent(fullKey)}`, {
        headers: { Authorization: `Bearer ${rest.token}` }
      });
      if (res.ok) {
        const body = (await res.json()) as { result?: string | null };
        return typeof body.result === 'string' ? body.result : null;
      }
    } catch (err: any) {
      console.warn(`[KOCH Redis REST] GET ${fullKey} failed:`, err?.message);
    }
  }

  // 3. In-memory fallback
  return memoryFallback.get(fullKey) ?? null;
}

async function rawSet(fullKey: string, encoded: string): Promise<boolean> {
  memoryFallback.set(fullKey, encoded);

  // 1. Native Redis (REDIS_URL)
  const client = getClient();
  if (client) {
    try {
      await client.set(fullKey, encoded);
      return true;
    } catch (err: any) {
      console.warn(`[KOCH Redis] SET ${fullKey} failed:`, err?.message);
    }
  }

  // 2. Upstash / Vercel KV REST fallback
  const rest = getRestConfig();
  if (rest) {
    try {
      const res = await fetch(`${rest.url}/set/${encodeURIComponent(fullKey)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rest.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(encoded)
      });
      if (res.ok) return true;
    } catch (err: any) {
      console.warn(`[KOCH Redis REST] SET ${fullKey} failed:`, err?.message);
    }
  }

  return false;
}

export async function getCollection<T>(
  name: CollectionKey,
  fallbackFactory: () => T
): Promise<{ data: T; fromStore: boolean }> {
  const raw = await rawGet(`${KEY_PREFIX}${name}`);
  if (raw !== null) {
    try {
      return { data: decodeValue<T>(raw), fromStore: true };
    } catch (err: any) {
      console.warn(`[KOCH Redis] Failed decoding ${name}, using fallback:`, err?.message);
    }
  }
  return { data: fallbackFactory(), fromStore: false };
}

export async function setCollection<T>(name: CollectionKey, value: T): Promise<boolean> {
  const encoded = encodeValue(value);
  const ok = await rawSet(`${KEY_PREFIX}${name}`, encoded);
  await rawSet(
    `${KEY_PREFIX}meta`,
    JSON.stringify({ lastSaved: new Date().toISOString(), lastCollection: name })
  );
  return ok;
}

export async function getStorageStatus(): Promise<{
  storage: 'redis' | 'memory';
  configured: boolean;
  connected: boolean;
  lastSaved: string | null;
}> {
  const configured = isRedisConfigured();
  let connected = false;

  const client = getClient();
  if (client) {
    try {
      const pong = await client.ping();
      connected = pong === 'PONG';
    } catch {
      connected = false;
    }
  } else if (getRestConfig()) {
    connected = true;
  }

  let lastSaved: string | null = null;
  const metaRaw = await rawGet(`${KEY_PREFIX}meta`);
  if (metaRaw) {
    try {
      const parsed = JSON.parse(metaRaw);
      lastSaved = parsed.lastSaved || null;
    } catch {}
  }

  return {
    storage: configured && connected ? 'redis' : 'memory',
    configured,
    connected,
    lastSaved
  };
}
