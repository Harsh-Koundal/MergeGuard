import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const webUrl = z.url({ protocol: /^https?$/ });
const origin = webUrl.refine(
  (value) => URL.canParse(value) && new URL(value).origin === value,
);
const secret = z.string().regex(/^[a-fA-F0-9]{64}$/);
const seconds = (value: number, max = 86400) =>
  z.coerce.number().int().min(1).max(max).default(value);
const limit = (value: number) =>
  z.coerce.number().int().min(1).max(100_000).default(value);
const redisUrl = z.url({ protocol: /^rediss?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  try {
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
  } catch {
    return false;
  }
  return (
    Boolean(url.hostname) &&
    !url.search &&
    !url.hash &&
    /^\/?\d*$/.test(url.pathname) &&
    url.port !== "0" &&
    Number(url.pathname.slice(1)) <= 65535
  );
});
const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    HOST: z.ipv4().default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65535),
    FRONTEND_URL: origin,
    BACKEND_URL: origin,
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/[^\s]+$/),
    REDIS_URL: redisUrl.optional(),
    REDIS_PREFIX: z
      .string()
      .regex(/^[\w-]{1,48}$/)
      .default("mergeguard"),
    REDIS_CONNECT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(1500),
    REDIS_COMMAND_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(50)
      .max(5000)
      .default(350),
    CACHE_PROFILE_TTL_SECONDS: seconds(300),
    CACHE_REPOSITORY_TTL_SECONDS: seconds(300),
    CACHE_ORGANIZATION_TTL_SECONDS: seconds(120),
    CACHE_PERMISSION_TTL_SECONDS: seconds(30, 300),
    INVITATION_TTL_SECONDS: seconds(86400, 604800),
    VERIFICATION_TTL_SECONDS: seconds(600, 1800),
    RATE_LIMIT_WINDOW_SECONDS: seconds(60, 3600),
    RATE_LIMIT_AUTH: limit(30),
    RATE_LIMIT_API: limit(120),
    RATE_LIMIT_SENSITIVE: limit(15),
    GITHUB_CLIENT_ID: z.string().trim().min(1),
    GITHUB_CLIENT_SECRET: z.string().trim().min(1),
    GITHUB_CALLBACK_URL: webUrl,
    GITHUB_APP_ID: z.string().regex(/^\d+$/),
    GITHUB_APP_SLUG: z.string().regex(/^[a-zA-Z0-9-]+$/),
    GITHUB_APP_PRIVATE_KEY: z
      .string()
      .min(1)
      .transform((value) => value.replaceAll("\\n", "\n")),
    GITHUB_WEBHOOK_SECRET: z.string().min(32),
    GITHUB_APP_SETUP_URL: webUrl,
    CHROME_EXTENSION_ID: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .string()
        .regex(/^[a-p]{32}$/)
        .optional(),
    ),
    SESSION_SECRET: secret,
    TOKEN_ENCRYPTION_KEY: secret,
  })
  .superRefine((config, ctx) => {
    if (
      config.GITHUB_CALLBACK_URL !==
      config.BACKEND_URL + "/auth/github/callback"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["GITHUB_CALLBACK_URL"],
        message: "Callback must match the backend",
      });
    }
    if (
      config.GITHUB_APP_SETUP_URL !==
      config.BACKEND_URL + "/github/installations/callback"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["GITHUB_APP_SETUP_URL"],
        message: "Setup URL must match the backend",
      });
    }
    if (config.NODE_ENV === "production") {
      for (const key of ["FRONTEND_URL", "BACKEND_URL"] as const) {
        if (!config[key].startsWith("https://")) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "HTTPS required",
          });
        }
      }
    }
    if (
      config.SESSION_SECRET.toLowerCase() ===
      config.TOKEN_ENCRYPTION_KEY.toLowerCase()
    ) {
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
    const keys = new Set(
      result.error.issues.map((issue) => issue.path.join(".")),
    );
    throw new Error(
      "Invalid or missing environment variables: " + [...keys].join(", "),
    );
  }
  return result.data;
}

export function loadConfig() {
  dotenv.config({
    path: fileURLToPath(new URL("../../../.env", import.meta.url)),
    quiet: true,
  });
  return parseConfig(process.env);
}
