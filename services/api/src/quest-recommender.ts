import type { MlFetchLike } from './ml-scoring.js';

/**
 * Talking to the quest recommender (`ml.md` System 2), on the same terms as the
 * anti-cheat scorer in `ml-scoring.ts`: unconfigured is normal, and every
 * failure means "no scores", which leaves the list sorted by distance.
 *
 * **It is never told whose history this is.** The service works a taste out
 * from the interactions it is sent and keeps nothing about a runner, so erasing
 * an account leaves nothing behind there (ADR-0012).
 */

export interface QuestRecommenderConfig {
  readonly url: string;
  /** Sent as a bearer token when the deployment sets one. */
  readonly token?: string;
  readonly timeoutMs: number;
}

/** The token is the scorer's: one Python service answers both. */
export const readQuestRecommenderConfig = (
  environment: NodeJS.ProcessEnv
): QuestRecommenderConfig | undefined => {
  const url = environment.ML_RECOMMENDER_URL?.trim();
  if (!url) return undefined;
  const token = environment.ML_SCORER_TOKEN?.trim();
  const timeoutMs = Number(environment.ML_RECOMMENDER_TIMEOUT_MS ?? 800);
  return {
    url,
    ...(token ? { token } : {}),
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 800
  };
};

export interface QuestRecommenderInput {
  readonly interactions: readonly { readonly questId: string; readonly weight: number }[];
  readonly questIds: readonly string[];
}

export type QuestRecommender = (
  input: QuestRecommenderInput
) => Promise<ReadonlyMap<string, number>>;

export const createQuestRecommender = (
  config: QuestRecommenderConfig,
  fetchLike: MlFetchLike = globalThis.fetch as unknown as MlFetchLike
): QuestRecommender => {
  return async ({ interactions, questIds }) => {
    const scores = new Map<string, number>();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchLike(`${config.url.replace(/\/$/, '')}/recommend`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(config.token ? { authorization: `Bearer ${config.token}` } : {})
        },
        body: JSON.stringify({
          interactions: interactions.map(({ questId, weight }) => ({ quest_id: questId, weight })),
          quest_ids: questIds
        }),
        signal: controller.signal
      });
      if (!response.ok) return scores;
      const body = (await response.json()) as { scores?: unknown } | null;
      if (typeof body?.scores !== 'object' || body.scores === null) return scores;
      const answered = new Map(Object.entries(body.scores));
      for (const questId of questIds) {
        const score: unknown = answered.get(questId);
        if (typeof score === 'number' && Number.isFinite(score)) scores.set(questId, score);
      }
      return scores;
    } catch {
      return new Map();
    } finally {
      clearTimeout(timer);
    }
  };
};
