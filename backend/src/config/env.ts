import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const webUrl = z.url({ protocol: /^https?$/ });
const origin = webUrl.refine((value) => URL.canParse(value) && new URL(value).origin === value);
const secret = z.string().regex(/^[a-fA-F0-9]{64}$/);
const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    PORT: z.coerce.number().int().min(1).max(65535),
    FRONTEND_URL: origin,
    BACKEND_URL: origin,
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/[^\s]+$/),
    GITHUB_CLIENT_ID: z.string().trim().min(1),
    GITHUB_CLIENT_SECRET: z.string().trim().min(1),
    GITHUB_CALLBACK_URL: webUrl,
    SESSION_SECRET: secret,
    TOKEN_ENCRYPTION_KEY: secret,
  })
  .superRefine((config, ctx) => {
    if (config.GITHUB_CALLBACK_URL !== config.BACKEND_URL + "/auth/github/callback") {
      ctx.addIssue({
        code: "custom",
        path: ["GITHUB_CALLBACK_URL"],
        message: "Callback must match the backend",
      });
    }
    if (config.NODE_ENV === "production") {
      for (const key of ["FRONTEND_URL", "BACKEND_URL"] as const) {
        if (!config[key].startsWith("https://")) {
          ctx.addIssue({ code: "custom", path: [key], message: "HTTPS required" });
        }
      }
    }
    if (config.SESSION_SECRET.toLowerCase() === config.TOKEN_ENCRYPTION_KEY.toLowerCase()) {
      ctx.addIssue({
        code: "custom",
        path: ["TOKEN_ENCRYPTION_KEY"],
        message: "Use independent keys",
      });
    }
  });

export type Config = z.infer<typeof schema>;

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Never put raw config values or credentials in startup logs.
    const keys = new Set(result.error.issues.map((issue) => issue.path.join(".")));
    throw new Error("Invalid or missing environment variables: " + [...keys].join(", "));
  }
  return result.data;
}

export function loadConfig() {
  dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
  return parseConfig(process.env);
}
