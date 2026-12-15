import { z } from "zod";
import { HttpError } from "../utils/errors.js";

export const id = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/)
  .toLowerCase();
const handle = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/);
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const logo = z
  .url({ protocol: /^https$/ })
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  });

export const createOrganization = z.strictObject({
  name: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} .&'’_()+-]*$/u),
  slug: slug.optional(),
  description: z.string().trim().max(500).optional(),
  logoUrl: logo.nullable().optional(),
  githubOrganization: handle.nullable().optional(),
});
export const updateOrganization = createOrganization
  .partial()
  .refine((data) => Object.keys(data).length > 0);
export const changeRole = z.strictObject({ role: z.enum(["ADMIN", "MEMBER"]) });
export const transfer = z.strictObject({ userId: id });
export const invite = z.strictObject({ username: handle });
export const respond = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export const listLimit = z.coerce.number().int().min(1).max(100).default(50);

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "invalid_input");
  return parsed.data;
}

export function slugFromName(name: string) {
  return (
    name
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 63)
      .replace(/^-|-$/g, "") || "organization"
  );
}
