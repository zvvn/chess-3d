import {
  chooseAiMove,
  getAiProfile,
  type AiDifficulty,
  type AiMoveResult,
} from '../../shared/chess/ai.js';
import type { AiWorkerRequest, AiWorkerResponse } from './aiWorker.js';

interface PendingRequest {
  id: number;
  fen: string;
  difficulty: AiDifficulty;
  maxTimeMs?: number;
  startedAt: number;
  targetDelayMs: number;
  resolve: (result: AiMoveResult | null) => void;
  delayTimer: ReturnType<typeof setTimeout> | null;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

export class AiController {
  private static embeddedWorkerBlobUrl: string | null = null;
  private worker: Worker | null = null;
  private workerFailed = false;
  private disposed = false;
  private nextRequestId = 1;
  private pending: PendingRequest | null = null;

  private ensureWorker(): Worker | null {
    if (this.disposed || this.workerFailed) return null;
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') {
      this.workerFailed = true;
      return null;
    }

    try {
      const embeddedWorkerSrc = (globalThis as { __CHESS3D_WORKER_SOURCE__?: string })
        .__CHESS3D_WORKER_SOURCE__;
      let worker: Worker;
      if (typeof embeddedWorkerSrc === 'string' && embeddedWorkerSrc.length > 0) {
        if (!AiController.embeddedWorkerBlobUrl) {
          AiController.embeddedWorkerBlobUrl = URL.createObjectURL(
            new Blob([embeddedWorkerSrc], { type: 'text/javascript' })
          );
        }
        worker = new Worker(AiController.embeddedWorkerBlobUrl);
      } else {
        worker = new Worker(new URL('./aiWorker.ts', import.meta.url), {
          type: 'module',
        });
      }

      worker.onmessage = (event: MessageEvent<AiWorkerResponse>): void => {
        this.handleWorkerResponse(event.data);
      };

      worker.onerror = (): void => {
        this.workerFailed = true;
        if (this.worker === worker) {
          this.worker.terminate();
          this.worker = null;
        }
        // Gracefully recover any currently in-flight request via async fallback
        if (this.pending && this.pending.fallbackTimer === null && this.pending.delayTimer === null) {
          this.runFallback(this.pending);
        }
      };

      this.worker = worker;
      return worker;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private handleWorkerResponse(data: AiWorkerResponse): void {
    const req = this.pending;
    if (!req || req.id !== data.id) {
      return;
    }
    this.completeWithNaturalDelay(req, data.result);
  }

  private completeWithNaturalDelay(req: PendingRequest, result: AiMoveResult | null): void {
    if (this.pending !== req) return;

    if (result === null) {
      this.clearTimers(req);
      this.pending = null;
      req.resolve(null);
      return;
    }

    const elapsed = Date.now() - req.startedAt;
    const remainingMs = Math.max(0, Math.round(req.targetDelayMs - elapsed));

    if (remainingMs <= 0) {
      this.clearTimers(req);
      this.pending = null;
      req.resolve(result);
      return;
    }

    req.delayTimer = setTimeout(() => {
      if (this.pending !== req) return;
      req.delayTimer = null;
      this.pending = null;
      req.resolve(result);
    }, remainingMs);
  }

  private runFallback(req: PendingRequest): void {
    // Yield briefly so the main UI / WebGL frame renders before running fallback search
    const leadMs = Math.min(60, Math.max(16, Math.round(req.targetDelayMs * 0.15)));
    req.fallbackTimer = setTimeout(() => {
      if (this.pending !== req) return;
      req.fallbackTimer = null;
      let result: AiMoveResult | null = null;
      try {
        result = chooseAiMove(
          req.fen,
          req.difficulty,
          req.maxTimeMs !== undefined ? { maxTimeMs: req.maxTimeMs } : undefined
        );
      } catch {
        result = null;
      }
      this.completeWithNaturalDelay(req, result);
    }, leadMs);
  }

  private clearTimers(req: PendingRequest): void {
    if (req.delayTimer !== null) {
      clearTimeout(req.delayTimer);
      req.delayTimer = null;
    }
    if (req.fallbackTimer !== null) {
      clearTimeout(req.fallbackTimer);
      req.fallbackTimer = null;
    }
  }

  public requestMove(
    fen: string,
    difficulty: AiDifficulty,
    options?: { maxTimeMs?: number }
  ): Promise<AiMoveResult | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }

    // Cancel any previous pending request before starting the new one
    this.cancelPending();

    const profile = getAiProfile(difficulty);
    const [minDelay, maxDelay] = profile.thinkDelayMs;
    const span = Math.max(0, maxDelay - minDelay);
    const targetDelayMs = minDelay + Math.random() * span;
    const id = this.nextRequestId++;

    return new Promise<AiMoveResult | null>((resolve) => {
      const req: PendingRequest = {
        id,
        fen,
        difficulty,
        maxTimeMs: options?.maxTimeMs,
        startedAt: Date.now(),
        targetDelayMs,
        resolve,
        delayTimer: null,
        fallbackTimer: null,
      };
      this.pending = req;

      const worker = this.ensureWorker();
      if (worker) {
        try {
          const message: AiWorkerRequest = {
            id,
            fen,
            difficulty,
            maxTimeMs: options?.maxTimeMs,
          };
          worker.postMessage(message);
          return;
        } catch {
          this.workerFailed = true;
          worker.terminate();
          this.worker = null;
        }
      }

      this.runFallback(req);
    });
  }

  public cancelPending(): void {
    if (!this.pending) return;
    const req = this.pending;
    this.pending = null;
    this.clearTimers(req);
    req.resolve(null);
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelPending();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
