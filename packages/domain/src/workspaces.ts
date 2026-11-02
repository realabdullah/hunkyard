import { z } from 'zod';

/** Repositories this machine has opened, so a PR link can find its local clone. */
export const WorkspaceRegistrySchema = z.object({
  version: z.literal(1),
  recent: z
    .array(
      z.object({
        root: z.string().min(1).max(4096),
        repository: z.string().max(200).optional(),
        openedAt: z.string().max(40),
      }),
    )
    .max(50),
});
export type WorkspaceRegistry = z.infer<typeof WorkspaceRegistrySchema>;

export const HubOpenRequestSchema = z
  .object({
    /** A GitHub PR link or a repository folder. */
    input: z.string().trim().min(1).max(4096),
    /** Local clone to use when the PR's repository has not been opened before. */
    folder: z.string().trim().min(1).max(4096).optional(),
  })
  .strict();
export type HubOpenRequest = z.infer<typeof HubOpenRequestSchema>;
