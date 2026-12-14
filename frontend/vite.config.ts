import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  // Export only the public API origin to the browser.
  const { BACKEND_URL = mode === "production" ? "" : "http://localhost:4000" } = loadEnv(
    mode,
    root,
    "BACKEND_URL",
  );
  return {
    plugins: [react()],
    define: { "import.meta.env.BACKEND_URL": JSON.stringify(BACKEND_URL) },
    server: { port: 5173, strictPort: true },
    test: { environment: "jsdom" },
  };
});
