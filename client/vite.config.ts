// vite config. three pages: /signin, /game and the web admin panel at /admin, which is an app of its own
import { defineConfig, type Plugin } from "vite";
import path from "node:path";

/**
 * In dev, vite's script in the page reloads it when its own connection drops and whenever a source file changes. That
 * would take the chat and the open windows from whoever is playing, so it connects again instead, and leaves running
 * changed code to the next refresh. Styles are still updated in place.
 */
const REPLACED_RELOADS: [string, string][] = [
  ["await waitForSuccessfulPing(url.href);\n          location.reload();", "await waitForSuccessfulPing(url.href);\n          transport.connect(createHMRHandler(handleMessage));"],
  ["timer = setTimeout(() => {\n      location.reload();\n    }, time);", 'timer = setTimeout(() => {\n      console.info("The client has changed: refresh the page to run the new code.");\n    }, time);'],
];
const keepPage = (): Plugin => ({
  name: "vmstation:keep-page",
  apply: "serve",
  transform(code, id) {
    if (!/\/vite\/dist\/client\/client\.mjs$/.test(id.split("?")[0])) return;
    for (const [reload, instead] of REPLACED_RELOADS) {
      if (code.includes(reload)) code = code.replace(reload, () => instead);
      else this.warn("vite's client isn't as expected: the page may reload by itself");
    }
    return { code, map: null };
  },
});

export default defineConfig({
  root: __dirname,
  plugins: [keepPage()],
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
        admin: path.resolve(__dirname, "admin.html"),
      },
    },
  },
});
