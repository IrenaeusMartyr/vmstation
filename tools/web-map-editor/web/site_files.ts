/** One of the files the website's map editor is made of, as dist/files.json lists them (server/site.ts) */
export interface SiteFile {
  /** start, looks, maps, maps/<path> or sheets/<icon> */
  name: string;
  /** Holds the content's hash, so the same address always has the same content */
  url: string;
  /** As it's sent */
  bytes: number;
}
