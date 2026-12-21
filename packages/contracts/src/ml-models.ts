import { Type, type Static } from '@sinclair/typebox';
import { DateTimeSchema, Strict, UuidSchema } from './common.js';

/**
 * The ML model registry, for staff (`ml.md` key constraint 4): the worker
 * proposes a model, and an admin promotes it.
 */
export const StaffMlModelSchema = Type.Object(
  {
    id: UuidSchema,
    kind: Type.Union([Type.Literal('anticheat'), Type.Literal('quest_recommend')]),
    version: Type.String({ minLength: 1, maxLength: 64 }),
    /** True for the one model of its kind in use. */
    live: Type.Boolean(),
    trainedOnRuns: Type.Integer({ minimum: 0 }),
    flagRate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    baselineFlagRate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    /** Whatever the trainer measured, plus the worker's advice for anti-cheat. */
    metrics: Type.Record(Type.String(), Type.Unknown()),
    note: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
    proposedAt: DateTimeSchema,
    promotedAt: Type.Optional(DateTimeSchema),
    retiredAt: Type.Optional(DateTimeSchema)
  },
  { $id: 'StaffMlModel' }
);

export const StaffMlModelListResponseSchema = Type.Object(
  { data: Type.Array(StaffMlModelSchema, { maxItems: 100 }) },
  { $id: 'StaffMlModelListResponse' }
);

export const StaffMlModelParamsSchema = Type.Object(
  { modelId: UuidSchema },
  { ...Strict, $id: 'StaffMlModelParams' }
);

export const StaffMlModelPromoteRequestSchema = Type.Object(
  {
    /** Why this model goes live. Kept on the model, so it can't be blank. */
    note: Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' })
  },
  { ...Strict, $id: 'StaffMlModelPromoteRequest' }
);

export type StaffMlModel = Static<typeof StaffMlModelSchema>;
export type StaffMlModelListResponse = Static<typeof StaffMlModelListResponseSchema>;
export type StaffMlModelParams = Static<typeof StaffMlModelParamsSchema>;
export type StaffMlModelPromoteRequest = Static<typeof StaffMlModelPromoteRequestSchema>;
