/**
 * The website's map editor, once it's in the browser's storage, is opened from there: this answers for the website. Until
 * all of it is there, and for what isn't part of it, the website is asked.
 */
import { CACHE, LIST, PAGE, type SiteFile } from "./site_files";

/** What a service worker has that a page doesn't */
interface WorkerScope {
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: "install" | "activate", hear: (e: { waitUntil(p: Promise<unknown>): void }) => void): void;
  addEventListener(type: "fetch", hear: (e: { request: Request; respondWith(answer: Promise<Response>): void }) => void): void;
}
const worker = self as unknown as WorkerScope;

async function answer(request: Request, path: string): Promise<Response> {
  const store = await caches.open(CACHE);
  let address = request.url;
  if (path === PAGE) {
    // The page goes by the list, so it's never newer or older than the rest
    const list = await store.match(LIST);
    const index = list && ((await list.json()) as SiteFile[]).find((f) => f.name === "page/index");
    if (index) address = index.url;
  }
  return (await store.match(address)) ?? fetch(request);
}

worker.addEventListener("install", (e) => e.waitUntil(worker.skipWaiting()));
worker.addEventListener("activate", (e) => e.waitUntil(worker.clients.claim()));
worker.addEventListener("fetch", (e) => {
  const path = new URL(e.request.url).pathname;
  // Whether there is a newer editor is the website's to say
  if (e.request.method !== "GET" || path === LIST) return;
  e.respondWith(answer(e.request, path));
});
