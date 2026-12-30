import { chooseAiMove, type AiDifficulty, type AiMoveResult } from '../../shared/chess/ai.js';
import {
  evaluatePosition,
  reviewGame,
  type GameReviewSummary,
  type PositionEval,
} from '../../shared/chess/analysis.js';
import type { MoveRecord } from '../../shared/chess/types.js';

export interface AiWorkerRequest {
  kind?: 'move';
  id: number;
  fen: string;
  difficulty: AiDifficulty;
  maxTimeMs?: number;
}

export interface AiWorkerResponse {
  kind?: 'move';
  id: number;
  result: AiMoveResult | null;
  error?: string;
}

export interface EvalWorkerRequest {
  kind: 'eval';
  id: number;
  fen: string;
  maxTimeMs?: number;
}

export interface EvalWorkerResponse {
  kind: 'eval';
  id: number;
  eval: PositionEval | null;
  error?: string;
}

export interface ReviewWorkerRequest {
  kind: 'review';
  id: number;
  initialFen: string;
  history: MoveRecord[];
  perPlyTimeMs?: number;
}

export interface ReviewProgressResponse {
  kind: 'review_progress';
  id: number;
  done: number;
  total: number;
}

export interface ReviewWorkerResponse {
  kind: 'review';
  id: number;
  review: GameReviewSummary | null;
  error?: string;
}

export type AnyAiWorkerRequest =
  | AiWorkerRequest
  | EvalWorkerRequest
  | ReviewWorkerRequest;

export type AnyAiWorkerResponse =
  | AiWorkerResponse
  | EvalWorkerResponse
  | ReviewProgressResponse
  | ReviewWorkerResponse;

interface DedicatedWorkerScopeLike {
  onmessage: ((event: MessageEvent<AnyAiWorkerRequest>) => void) | null;
  postMessage(message: AnyAiWorkerResponse): void;
}

const workerScope = globalThis as unknown as DedicatedWorkerScopeLike;

workerScope.onmessage = (event: MessageEvent<AnyAiWorkerRequest>): void => {
  const msg = event.data;
  if (!msg) return;

  if (msg.kind === 'eval') {
    try {
      const positionEval = evaluatePosition(
        msg.fen,
        msg.maxTimeMs !== undefined ? { maxTimeMs: msg.maxTimeMs } : undefined
      );
      const response: EvalWorkerResponse = {
        kind: 'eval',
        id: msg.id,
        eval: positionEval,
      };
      workerScope.postMessage(response);
    } catch (err) {
      const response: EvalWorkerResponse = {
        kind: 'eval',
        id: msg.id,
        eval: null,
        error: err instanceof Error ? err.message : String(err),
      };
      workerScope.postMessage(response);
    }
    return;
  }

  if (msg.kind === 'review') {
    try {
      const review = reviewGame(msg.initialFen, msg.history, {
        ...(msg.perPlyTimeMs !== undefined ? { perPlyTimeMs: msg.perPlyTimeMs } : {}),
        onProgress: (done, total) => {
          const progress: ReviewProgressResponse = {
            kind: 'review_progress',
            id: msg.id,
            done,
            total,
          };
          workerScope.postMessage(progress);
        },
      });
      const response: ReviewWorkerResponse = {
        kind: 'review',
        id: msg.id,
        review,
      };
      workerScope.postMessage(response);
    } catch (err) {
      const response: ReviewWorkerResponse = {
        kind: 'review',
        id: msg.id,
        review: null,
        error: err instanceof Error ? err.message : String(err),
      };
      workerScope.postMessage(response);
    }
    return;
  }

  const { id, fen, difficulty, maxTimeMs } = msg;
  try {
    const result = chooseAiMove(
      fen,
      difficulty,
      maxTimeMs !== undefined ? { maxTimeMs } : undefined
    );
    const response: AiWorkerResponse = { kind: 'move', id, result };
    workerScope.postMessage(response);
  } catch (err) {
    const response: AiWorkerResponse = {
      kind: 'move',
      id,
      result: null,
      error: err instanceof Error ? err.message : String(err),
    };
    workerScope.postMessage(response);
  }
};
