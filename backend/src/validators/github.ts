import { z } from "zod";

export const randomValue = z.string().regex(/^[\w-]{43}$/);
export const callbackQuery = z.union([
  z.strictObject({
    state: randomValue,
    code: z.string().regex(/^[\w.-]{1,512}$/),
  }),
  z.strictObject({
    state: randomValue,
    error: z.string().min(1).max(128),
    error_description: z.string().max(2048).optional(),
    error_uri: z.string().max(2048).optional(),
  }),
]);

export const tokenResponse = z.object({
  access_token: z.string().min(1).max(4096),
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().int().positive().optional(),
});

const httpsUrl = z.url({ protocol: /^https$/ });
const githubUrl = httpsUrl.refine(
  (value) => URL.canParse(value) && new URL(value).origin === "https://github.com",
);
export const publicProfile = z.object({
  githubId: z.string().regex(/^\d+$/),
  username: z.string().min(1).max(255),
  avatarUrl: httpsUrl,
  profileUrl: githubUrl,
});
export const githubUser = z
  .object({
    id: z.number().int().positive(),
    login: z.string().min(1).max(255),
    avatar_url: httpsUrl,
    html_url: githubUrl,
  })
  .transform(({ id, login, avatar_url, html_url }) => ({
    githubId: String(id),
    username: login,
    avatarUrl: avatar_url,
    profileUrl: html_url,
  }));
