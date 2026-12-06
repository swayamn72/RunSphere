import type { QuestDetail, QuestSummary } from '@runsphere/contracts';

export interface ValidatedActivityOutput {
  activeDurationSeconds: number;
  distanceMeters: number;
  acceptedPointCount: number;
  rejectedPointCount: number;
  rejectedGapCount: number;
}

/** Progress is derived only from the server validation output, never client-recorded totals. */
export const weeklyProgressFrom = (outputs: readonly ValidatedActivityOutput[]) => ({
  activeMinutes: Math.floor(
    outputs.reduce((total, output) => total + output.activeDurationSeconds, 0) / 60
  ),
  distanceMeters: Math.round(outputs.reduce((total, output) => total + output.distanceMeters, 0))
});

export const isPublishedQuest = (quest: Pick<QuestSummary, 'checkpointCount'>): boolean =>
  quest.checkpointCount > 0;

export type { QuestDetail, QuestSummary };
export * from './gamification.js';
export * from './turf-points.js';
export * from './progression.js';
export * from './achievement.js';
export * from './challenge.js';
export * from './notification-delivery.js';
export * from './legal.js';
export * from './notification-catalogue.js';
export * from './club.js';
export * from './global-board.js';
export * from './competition.js';
export * from './moderation.js';
export * from './content-filter.js';
export * from './campaign.js';
export * from './territory.js';
export * from './territory-scoring.js';
export * from './territory-season.js';
export * from './territory-claim.js';
export * from './h3-indexer.js';
export * from './territory-geo.js';
export * from './territory-claim-season.js';
export * from './ghost-race.js';
export * from './ml-features.js';
export * from './ml-anticheat.js';
export * from './quest-recommendation.js';
export * from './run-integrity.js';
export * from './run-verification.js';
export * from './territory-recommendation.js';
export * from './route-suggestion.js';
export * from './claim-trading.js';
export * from './social-identity.js';
export * from './run-metrics.js';
export * from './route-thumbnail.js';
export * from './run-source.js';
