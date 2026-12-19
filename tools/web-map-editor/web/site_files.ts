/** One of the files the website's map editor is made of, as dist/files.json lists them (server/site.ts) */
export interface SiteFile {
  /** start, looks, maps, maps/<path>, sheets/<icon>, or one of the page's own: page/index, page/script and page/style */
  name: string;
  /** Holds the content's hash, so the same address always has the same content */
  url: string;
  /** As it's sent */
  bytes: number;
}

/** Where the website has the editor */
export const PAGE = "/map-editor";
/** The list of everything it's made of */
export const LIST = `${PAGE}/files.json`;
export const WORKER = `${PAGE}/worker.js`;
/** What the browser's storage calls it */
export const CACHE = "map-editor-site";
