/**
 * mediasoup Worker pool manager.
 *
 * Spawns N Workers (one per CPU core by default) and assigns routers
 * to them via round-robin. Workers run as separate C++ processes
 * managed by mediasoup.
 *
 * A worker that dies is logged and removed from the pool; it is not respawned.
 *
 * @module server/sfu/worker-manager
 */

import { cpus } from 'node:os';
import { createWorker } from 'mediasoup';
import type { types as mediasoupTypes } from 'mediasoup';
import type { WorkerManager } from './types';

/**
 * Create and initialize a Worker pool.
 *
 * @param workerBinPath - Absolute path to the mediasoup-worker binary.
 * @param numWorkers - Number of workers to spawn. Defaults to CPU core count (capped at 8).
 * @throws If any worker fails to spawn during initial creation.
 */
export async function createWorkerManager(
  workerBinPath: string,
  numWorkers?: number,
): Promise<WorkerManager> {
  const count = numWorkers ?? Math.min(cpus().length, 8);
  if (count < 1) {
    throw new Error(`[SFU:WorkerManager] numWorkers must be >= 1, got ${count}`);
  }

  console.log(`[SFU:WorkerManager] Spawning ${count} mediasoup worker(s)...`);

  /** Live workers only: a dead one is removed. */
  const workers = new Set<mediasoupTypes.Worker>();
  let closed = false;
  let nextIndex = 0;

  for (let i = 0; i < count; i++) {
    const worker = await createWorker({
      logLevel: 'warn',
      workerBin: workerBinPath,
    });

    worker.on('died', (error: Error) => {
      workers.delete(worker);
      console.error(
        `[SFU:WorkerManager] Worker died ${error.message} — removed from pool, ` +
          `${workers.size} left`,
      );
    });

    workers.add(worker);
    console.log(`[SFU:WorkerManager] Worker ${i + 1}/${count} ready (pid ${worker.pid})`);
  }

  /**
   * Get the next live worker via round-robin.
   *
   * @throws If no workers are available (all dead or pool was closed).
   */
  function getNextWorker(): mediasoupTypes.Worker {
    if (closed) {
      throw new Error('[SFU:WorkerManager] No workers available — pool was closed');
    }

    const worker = [...workers][nextIndex % workers.size];
    if (!worker) {
      throw new Error('[SFU:WorkerManager] No workers available — all workers are dead');
    }
    nextIndex = (nextIndex + 1) % workers.size;
    return worker;
  }

  /** Shut down all workers. */
  function close(): void {
    if (closed) return;
    closed = true;
    console.log(`[SFU:WorkerManager] Closing ${workers.size} worker(s)...`);
    for (const worker of workers) {
      worker.close();
    }
    workers.clear();
  }

  return {
    getNextWorker,
    get workerCount() {
      return workers.size;
    },
    close,
  };
}
