// vite config. four pages: /signin, /game, /map-editor and the web admin panel at /admin, which is an app of its own
import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
  root: __dirname,
  publicDir: "public",
  resolve: { alias: { "@vmstation/shared": path.resolve(__dirname, "../shared/src/index.ts") } },
  // in dev the game server runs vite as middleware (build/dev.sh), so there's no separate dev server to proxy from
  server: { hmr: { port: Number(process.env.VMSTATION_HMR_PORT ?? 24678) } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        signin: path.resolve(__dirname, "signin.html"),
        game: path.resolve(__dirname, "game.html"),
        "map-editor": path.resolve(__dirname, "map-editor.html"),
        admin: path.resolve(__dirname, "admin.html"),
      },
    },
  },
});
