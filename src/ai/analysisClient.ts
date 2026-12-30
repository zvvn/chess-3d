import {
  evaluatePosition as evaluatePositionSync,
  reviewGame as reviewGameSync,
  type GameReviewSummary,
  type PositionEval,
} from '../../shared/chess/analysis.js';
import type { MoveRecord } from '../../shared/chess/types.js';
import type {
  AnyAiWorkerResponse,
  EvalWorkerRequest,
  ReviewWorkerRequest,
} from './aiWorker.js';

interface PendingEvalRequest {
  id: number;
  fen: string;
  maxTimeMs?: number;
  resolve: (result: PositionEval | null) => void;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

interface PendingReviewRequest {
  id: number;
  initialFen: string;
  history: MoveRecord[];
  perPlyTimeMs?: number;
  onProgress?: (done: number, total: number) => void;
  resolve: (result: GameReviewSummary | null) => void;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

export class AnalysisController {
  private static embeddedWorkerBlobUrl: string | null = null;
  private worker: Worker | null = null;
  private workerFailed = false;
  private disposed = false;
  private nextRequestId = 1;
  private pendingEval: PendingEvalRequest | null = null;
  private pendingReview: PendingReviewRequest | null = null;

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
        if (!AnalysisController.embeddedWorkerBlobUrl) {
          AnalysisController.embeddedWorkerBlobUrl = URL.createObjectURL(
            new Blob([embeddedWorkerSrc], { type: 'text/javascript' })
          );
        }
        worker = new Worker(AnalysisController.embeddedWorkerBlobUrl);
      } else {
        worker = new Worker(new URL('./aiWorker.ts', import.meta.url), {
          type: 'module',
        });
      }

      worker.onmessage = (event: MessageEvent<AnyAiWorkerResponse>): void => {
        if (this.worker !== worker) return;
        this.handleWorkerMessage(event.data);
      };

      worker.onerror = (): void => {
        if (this.worker !== worker) return;
        this.handleWorkerFailure(worker);
      };

      this.worker = worker;
      return worker;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private handleWorkerFailure(failedWorker: Worker): void {
    this.workerFailed = true;
    if (this.worker === failedWorker) {
      this.worker = null;
    }
    try {
      failedWorker.terminate();
    } catch {
      // Ignore termination errors on already-failed workers
    }
    if (this.pendingEval && this.pendingEval.fallbackTimer === null) {
      this.runEvalFallback(this.pendingEval);
    }
    if (this.pendingReview && this.pendingReview.fallbackTimer === null) {
      this.runReviewFallback(this.pendingReview);
    }
  }

  private handleWorkerMessage(data: AnyAiWorkerResponse): void {
    if (!data) return;

    if (data.kind === 'eval') {
      const req = this.pendingEval;
      if (!req || req.id !== data.id) return;
      this.clearEvalTimer(req);
      this.pendingEval = null;
      req.resolve(data.eval);
      return;
    }

    if (data.kind === 'review_progress') {
      const req = this.pendingReview;
      if (!req || req.id !== data.id) return;
      req.onProgress?.(data.done, data.total);
      return;
    }

    if (data.kind === 'review') {
      const req = this.pendingReview;
      if (!req || req.id !== data.id) return;
      this.clearReviewTimer(req);
      this.pendingReview = null;
      req.resolve(data.review);
    }
  }

  private clearEvalTimer(req: PendingEvalRequest): void {
    if (req.fallbackTimer !== null) {
      clearTimeout(req.fallbackTimer);
      req.fallbackTimer = null;
    }
  }

  private clearReviewTimer(req: PendingReviewRequest): void {
    if (req.fallbackTimer !== null) {
      clearTimeout(req.fallbackTimer);
      req.fallbackTimer = null;
    }
  }

  private runEvalFallback(req: PendingEvalRequest): void {
    req.fallbackTimer = setTimeout(() => {
      if (this.pendingEval !== req) return;
      req.fallbackTimer = null;
      let result: PositionEval | null = null;
      try {
        result = evaluatePositionSync(
          req.fen,
          req.maxTimeMs !== undefined ? { maxTimeMs: req.maxTimeMs } : undefined
        );
      } catch {
        result = null;
      }
      if (this.pendingEval !== req) return;
      this.pendingEval = null;
      req.resolve(result);
    }, 0);
  }

  private runReviewFallback(req: PendingReviewRequest): void {
    req.fallbackTimer = setTimeout(() => {
      if (this.pendingReview !== req) return;
      req.fallbackTimer = null;
      let result: GameReviewSummary | null = null;
      try {
        result = reviewGameSync(req.initialFen, req.history, {
          ...(req.perPlyTimeMs !== undefined ? { perPlyTimeMs: req.perPlyTimeMs } : {}),
          onProgress: (done, total) => {
            if (this.pendingReview === req) {
              req.onProgress?.(done, total);
            }
          },
        });
      } catch {
        result = null;
      }
      if (this.pendingReview !== req) return;
      this.pendingReview = null;
      req.resolve(result);
    }, 0);
  }

  private dispatchEval(req: PendingEvalRequest): void {
    const worker = this.ensureWorker();
    if (worker) {
      try {
        const message: EvalWorkerRequest = {
          kind: 'eval',
          id: req.id,
          fen: req.fen,
          maxTimeMs: req.maxTimeMs,
        };
        worker.postMessage(message);
        return;
      } catch {
        this.handleWorkerFailure(worker);
        return;
      }
    }

    this.runEvalFallback(req);
  }

  private dispatchReview(req: PendingReviewRequest): void {
    const worker = this.ensureWorker();
    if (worker) {
      try {
        const message: ReviewWorkerRequest = {
          kind: 'review',
          id: req.id,
          initialFen: req.initialFen,
          history: req.history,
          perPlyTimeMs: req.perPlyTimeMs,
        };
        worker.postMessage(message);
        return;
      } catch {
        this.handleWorkerFailure(worker);
        return;
      }
    }

    this.runReviewFallback(req);
  }

  public evaluatePosition(
    fen: string,
    options?: { maxTimeMs?: number }
  ): Promise<PositionEval | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }

    this.cancelEval();

    const id = this.nextRequestId++;
    return new Promise<PositionEval | null>((resolve) => {
      const req: PendingEvalRequest = {
        id,
        fen,
        maxTimeMs: options?.maxTimeMs,
        resolve,
        fallbackTimer: null,
      };
      this.pendingEval = req;
      this.dispatchEval(req);
    });
  }

  public reviewGame(
    initialFen: string,
    history: readonly MoveRecord[],
    options?: {
      perPlyTimeMs?: number;
      onProgress?: (done: number, total: number) => void;
    }
  ): Promise<GameReviewSummary | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }

    this.cancelReview();

    const id = this.nextRequestId++;
    const copiedHistory = history.map((m) => ({ ...m }));

    return new Promise<GameReviewSummary | null>((resolve) => {
      const req: PendingReviewRequest = {
        id,
        initialFen,
        history: copiedHistory,
        perPlyTimeMs: options?.perPlyTimeMs,
        onProgress: options?.onProgress,
        resolve,
        fallbackTimer: null,
      };
      this.pendingReview = req;
      this.dispatchReview(req);
    });
  }

  public cancelEval(): void {
    if (!this.pendingEval) return;
    const req = this.pendingEval;
    this.pendingEval = null;
    this.clearEvalTimer(req);
    req.resolve(null);
  }

  public cancelReview(): void {
    if (!this.pendingReview) return;
    const req = this.pendingReview;
    const wasInWorker = req.fallbackTimer === null && this.worker !== null;
    this.pendingReview = null;
    this.clearReviewTimer(req);
    if (wasInWorker && this.worker) {
      // Always terminate an in-flight synchronous worker review immediately so it stops burning CPU
      const staleWorker = this.worker;
      this.worker = null;
      try {
        staleWorker.terminate();
      } catch {
        // Ignore termination errors
      }
      // Re-dispatch any queued live eval onto a fresh worker (or fallback) so it never stalls
      if (!this.disposed && this.pendingEval && this.pendingEval.fallbackTimer === null) {
        this.dispatchEval(this.pendingEval);
      }
    }
    req.resolve(null);
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelEval();
    this.cancelReview();
    if (this.worker) {
      const activeWorker = this.worker;
      this.worker = null;
      try {
        activeWorker.terminate();
      } catch {
        // Ignore termination errors
      }
    }
  }
}
