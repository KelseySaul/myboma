// Runs the API (server.bundle.mjs) as several worker processes sharing one port, so a
// VPS uses all its cores and deploys restart workers one at a time with no downtime.
//
//   WEB_CONCURRENCY   workers to run (default: CPU cores - 1, at least 2)
//   SIGHUP            rolling restart onto the newly built bundle (systemctl reload)
//   SIGTERM / SIGINT  graceful stop
//
// Only worker slot 0 runs the in-process daily jobs (node-cron); the others get
// EXTERNAL_CRON=true, so tenants never receive the same reminder once per worker.
import cluster from 'node:cluster';
import {availableParallelism} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const bundle = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.bundle.mjs');
const requested = Number.parseInt(process.env.WEB_CONCURRENCY ?? '', 10);
const count = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 16) : Math.max(2, availableParallelism() - 1);
const STOP_TIMEOUT_MS = 30_000;
const READY_TIMEOUT_MS = 60_000;

if (count === 1) {
  await import(bundle);
} else {
  const log = (message) => console.log(`[cluster] ${message}`);
  const cronDisabled = process.env.EXTERNAL_CRON === 'true';
  /** slot -> current worker */
  const slots = new Map();
  let stopping = false;
  let rolling = false;

  cluster.setupPrimary({exec: bundle});

  const fork = (slot) => {
    const worker = cluster.fork({
      MYBOMA_WORKER_SLOT: String(slot),
      EXTERNAL_CRON: cronDisabled || slot !== 0 ? 'true' : 'false',
    });
    worker.slot = slot;
    worker.startedAt = Date.now();
    slots.set(slot, worker);
    return worker;
  };

  const waitForListening = (worker) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`worker ${worker.process.pid} did not start in time`)), READY_TIMEOUT_MS);
      worker.once('listening', () => {
        clearTimeout(timer);
        resolve();
      });
      worker.once('exit', () => {
        clearTimeout(timer);
        reject(new Error(`worker ${worker.process.pid} exited while starting`));
      });
    });

  const stopWorker = (worker) =>
    new Promise((resolve) => {
      if (worker.isDead()) return resolve();
      worker.retiring = true;
      const timer = setTimeout(() => worker.kill('SIGKILL'), STOP_TIMEOUT_MS);
      worker.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      worker.disconnect();
    });

  // Replace crashed workers; back off if one keeps dying right after starting.
  const quickDeaths = new Map();
  cluster.on('exit', (worker, code, signal) => {
    if (stopping || worker.retiring || worker.onTrial || slots.get(worker.slot) !== worker) return;
    const quick = Date.now() - worker.startedAt < 10_000;
    const deaths = quick ? (quickDeaths.get(worker.slot) ?? 0) + 1 : 0;
    quickDeaths.set(worker.slot, deaths);
    const delay = Math.min(deaths * 2_000, 30_000);
    log(`worker ${worker.process.pid} (slot ${worker.slot}) exited (${signal ?? code}); restarting in ${delay / 1000}s`);
    setTimeout(() => {
      if (!stopping) fork(worker.slot);
    }, delay);
  });

  // Start a replacement, wait until it accepts connections, then retire the old one.
  const rollingRestart = async () => {
    if (rolling || stopping) return;
    rolling = true;
    log('rolling restart started');
    try {
      for (let slot = 0; slot < count; slot += 1) {
        const old = slots.get(slot);
        if (old) old.retiring = true;
        const next = fork(slot);
        next.onTrial = true;
        try {
          await waitForListening(next);
          next.onTrial = false;
        } catch (error) {
          // Keep the old worker serving; the new bundle is probably broken.
          log(`aborting rolling restart: ${error.message}`);
          if (!next.isDead()) next.kill('SIGKILL');
          if (old && !old.isDead()) {
            old.retiring = false;
            slots.set(slot, old);
          }
          return;
        }
        if (old) await stopWorker(old);
      }
      log('rolling restart finished');
    } finally {
      rolling = false;
    }
  };

  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log(`${signal} received; stopping ${slots.size} workers`);
    await Promise.all([...slots.values()].map(stopWorker));
    process.exit(0);
  };

  process.on('SIGHUP', () => void rollingRestart());
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  log(`primary ${process.pid} starting ${count} workers`);
  for (let slot = 0; slot < count; slot += 1) fork(slot);
}
