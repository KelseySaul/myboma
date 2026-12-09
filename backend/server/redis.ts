import Redis from 'ioredis';

/**
 * Optional Redis on the same host (REDIS_URL, e.g. redis://:password@127.0.0.1:6379).
 *
 * The API runs as several cluster workers (backend/cluster.mjs), so anything that must be
 * shared between them lives here: rate-limit counters and cache invalidation. Without
 * REDIS_URL everything falls back to per-process memory, which is correct for one worker.
 * Redis trouble never takes the API down: commands fail fast and callers fail open.
 */

const url = process.env.REDIS_URL;

const connect = (role: string) => {
  const client = new Redis(url!, {
    // Fail fast instead of queueing requests behind a dead connection.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });
  let warned = false;
  client.on('error', (error) => {
    if (warned) return;
    warned = true;
    console.warn(`[Redis] ${role} connection problem; falling back where possible:`, error.message);
  });
  client.on('ready', () => {
    warned = false;
  });
  return client;
};

let commandClient: Redis | null | undefined;

/** The shared command connection, or null when REDIS_URL is not set. */
export const getRedis = (): Redis | null => {
  if (commandClient === undefined) commandClient = url ? connect('command') : null;
  return commandClient;
};

const INVALIDATE_CHANNEL = 'myboma:invalidate';
const handlers = new Map<string, Set<() => void>>();
let subscriber: Redis | null = null;

/** Runs `handler` whenever any worker calls `broadcastInvalidate(topic)` (this one included). */
export const onInvalidate = (topic: string, handler: () => void) => {
  if (!handlers.has(topic)) handlers.set(topic, new Set());
  handlers.get(topic)!.add(handler);
  if (!url || subscriber) return;
  subscriber = connect('subscriber');
  void subscriber.subscribe(INVALIDATE_CHANNEL).catch(() => undefined);
  subscriber.on('message', (_channel, message: string) => {
    handlers.get(message)?.forEach((run) => run());
  });
};

/** Tells every worker to drop its local copy of `topic`. Always clears this worker first. */
export const broadcastInvalidate = (topic: string) => {
  handlers.get(topic)?.forEach((run) => run());
  const client = getRedis();
  if (client) void client.publish(INVALIDATE_CHANNEL, topic).catch(() => undefined);
};
