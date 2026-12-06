import { z } from "zod";
import { ModelTargetSchema } from "./model-config";

/** `GET /health`: the repository's model target and its folder name, for display only. */
export const HealthResponseSchema = z.object({ ok: z.literal(true), target: ModelTargetSchema, name: z.string().nullable() });
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** `GET /github/repository`: the `owner/name` a PR number resolves against. */
export const GithubRepositoryResponseSchema = z.object({ repository: z.string().min(1) });
