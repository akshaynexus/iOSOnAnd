import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import path from "node:path";
import tsconfigPaths from "vite-tsconfig-paths";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { fumadocsMdx } from "fumadocs-mdx/vite";

// Dev server: PORT env (default 3000). host: true listens on every address,
// IPv4 and IPv6, so http://localhost (::1 first on some machines) and
// http://127.0.0.1 both work. strictPort fails loudly instead of moving to
// another port that the CLI's TRACKER_URL would not point at.
const port = Number(process.env.PORT) || 3000;

// GET /cli.mjs and GET /SKILL.md are Worker routes (src/routes/cli[.]mjs.ts,
// src/routes/SKILL[.]md.ts, imported ?raw). In dev, Vite's own transform
// middleware would answer those URLs first (both files exist in the root, so
// Vite serves cli.mjs as a rewritten browser module), so this dev-only
// middleware serves them as raw files ahead of it.
const RAW_ROOT_FILES: Record<string, { file: string; type: string }> = {
  "/cli.mjs": { file: "cli.mjs", type: "text/javascript; charset=utf-8" },
  "/SKILL.md": { file: "SKILL.md", type: "text/markdown; charset=utf-8" },
};
const cliRaw: Plugin = {
  name: "iosonand-cli-raw",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      const hit = RAW_ROOT_FILES[(req.url || "").split("?")[0]];
      if (!hit) return next();
      res.setHeader("content-type", hit.type);
      res.setHeader("cache-control", "no-store");
      res.setHeader("x-content-type-options", "nosniff");
      res.end(req.method === "HEAD" ? undefined : readFileSync(path.join(server.config.root, hit.file)));
    });
  },
};

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
  },
  server: { host: true, port, strictPort: true },
  preview: { host: true, port, strictPort: true },
  plugins: [
    cliRaw,
    // Compiles content/docs/*.mdx into JS modules at build time (the
    // defineDocs macro in src/lib/source.ts), so /docs needs no fs at runtime.
    fumadocsMdx(),
    tsconfigPaths(),
    tanstackStart(),
    viteReact(),
    tailwindcss(),
    // Builds the SSR environment into the Worker. Keep the server bundle
    // lean: no heavy top-level imports (Workers 128 MB / ~1 s startup).
    cloudflare({ viteEnvironment: { name: "ssr" } }),
  ],
});
