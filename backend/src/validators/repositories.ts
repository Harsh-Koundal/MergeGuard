import { z } from "zod";
import { HttpError } from "../utils/errors.js";

export const installationId = z.coerce.number().int().positive().safe();
export const repositoryId = z.coerce.number().int().positive().safe();
export const installationCallback = z.strictObject({
  installation_id: installationId,
  setup_action: z.enum(["install", "update"]),
  state: z.string().regex(/^[\w-]{43}$/),
});
export const repositoryConnection = z.strictObject({
  installationId,
  githubRepositoryId: repositoryId,
});
export const repositorySettings = z
  .strictObject({
    mergeGuardEnabled: z.boolean().optional(),
    protectedBranches: z
      .array(z.string().trim().min(1).max(255).regex(/^[^\u0000-\u001f\u007f]+$/))
      .max(100)
      .refine((branches) => new Set(branches.map((branch) => branch.toLowerCase())).size === branches.length)
      .optional(),
    mergeUsers: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).max(500).optional(),
    reviewUsers: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).max(500).optional(),
    administrators: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).max(500).optional(),
    defaultMergePermission: z.enum(["ALL_MEMBERS", "ASSIGNED_USERS", "ADMINS_ONLY", "NONE"]).optional(),
    auditLogging: z.boolean().optional(),
    requiredApprovals: z.number().int().min(0).max(6).optional(),
    requiredChecks: z.array(z.string().trim().min(1).max(255)).max(100)
      .refine((checks) => new Set(checks.map((check) => check.toLowerCase())).size === checks.length)
      .optional(),
  })
  .refine((settings) => Object.keys(settings).length > 0);

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "invalid_input");
  return result.data;
}
