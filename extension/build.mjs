import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { build } from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, "dist");

function publicOrigin(value, label) {
  const parsed = new URL(value);
  const loopback =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "[::1]";
  if (parsed.protocol === "http:" && !loopback)
    throw new Error(`${label} must use HTTPS outside localhost`);
  if (
    !["https:", "http:"].includes(parsed.protocol) ||
    parsed.origin !== value
  ) {
    throw new Error(`${label} must be an HTTP(S) origin without a path`);
  }
  return parsed.origin;
}

const apiOrigin = publicOrigin(
  process.env.MERGEGUARD_API_ORIGIN ?? "http://localhost:4000",
  "MERGEGUARD_API_ORIGIN",
);
const dashboardOrigin = publicOrigin(
  process.env.MERGEGUARD_DASHBOARD_URL ?? "http://localhost:5173",
  "MERGEGUARD_DASHBOARD_URL",
);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await build({
  entryPoints: {
    background: path.join(root, "src/background.ts"),
    content: path.join(root, "src/content.ts"),
    popup: path.join(root, "src/popup.ts"),
  },
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome120",
  outdir: output,
  entryNames: "[name]",
  define: {
    __MG_API_ORIGIN__: JSON.stringify(apiOrigin),
    __MG_DASHBOARD_URL__: JSON.stringify(dashboardOrigin),
  },
});
await cp(path.join(root, "popup.html"), path.join(output, "popup.html"));
await cp(path.join(root, "popup.css"), path.join(output, "popup.css"));
const manifest = {
  manifest_version: 3,
  name: "MergeGuard",
  version: "0.1.0",
  description: "View MergeGuard policy status on GitHub pull requests.",
  permissions: ["storage"],
  host_permissions: ["https://github.com/*", `${apiOrigin}/*`],
  background: { service_worker: "background.js" },
  action: { default_title: "MergeGuard", default_popup: "popup.html" },
  content_scripts: [
    {
      matches: ["https://github.com/*"],
      js: ["content.js"],
      run_at: "document_idle",
    },
  ],
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'",
  },
};
await writeFile(
  path.join(output, "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(`Built Chrome extension for ${apiOrigin}`);
