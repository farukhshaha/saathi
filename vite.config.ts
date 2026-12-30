import { defineConfig, loadEnv } from "vite";
import preact from "@preact/preset-vite";
import { createApiMiddleware } from "./server/middleware";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  if (env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY) {
    process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
  }
  return {
    plugins: [
      preact(),
      {
        name: "saathi-local-api",
        configureServer(server) {
          server.middlewares.use(createApiMiddleware());
        },
        configurePreviewServer(server) {
          server.middlewares.use(createApiMiddleware());
        },
      },
    ],
    build: {
      target: "es2022",
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: undefined,
        },
      },
    },
    server: {
      host: true,
      port: 5173,
    },
  };
});
