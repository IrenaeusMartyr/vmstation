// vite config. two pages: /signin and /game. in dev, api + websocket calls get proxied to the game server
import { defineConfig } from "vite";
import path from "node:path";

const SERVER = process.env.VMSTATION_SERVER ?? "http://localhost:3000";

export default defineConfig({
  root: __dirname,
  publicDir: "public",
  resolve: { alias: { "@vmstation/shared": path.resolve(__dirname, "../shared/src/index.ts") } },
  server: {
    port: 5173,
    proxy: {
      "/auth": SERVER,
      "/api": SERVER,
      "/wiki": SERVER,
      // the game websocket connects straight to the server port in dev (see game/net.ts)
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        signin: path.resolve(__dirname, "signin.html"),
        game: path.resolve(__dirname, "game.html"),
      },
    },
  },
});
