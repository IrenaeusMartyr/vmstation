// error_handler/error_viewer.dm: GLOB.error_cache. Every runtime kept by the line that threw it, with who was acting
// and where, viewed organized by source or as one list through the admin Topic()'s viewruntime links.
import { escapeHtml as e } from "../engine/atom";
import type { Mob } from "../engine/mob";
import type { Turf } from "../engine/turf";
import type { Player } from "../net/player";
import { holderHref } from "./player_panel";
import { setRuntimeHook } from "../controllers/master";
import { hrefToken } from "./holder";

const timeStamp = () => new Date().toISOString().slice(11, 19);
/** GLOB.total_runtimes */
export let totalRuntimes = 0;
/** GLOB.total_runtimes_skipped */
export const totalRuntimesSkipped = 0;

let nextId = 1;
const viewers = new Map<number, ErrorViewer>();

abstract class ErrorViewer {
  readonly id = nextId++;
  name = "";
  constructor() {
    viewers.set(this.id, this);
  }
  /** show_to() */
  abstract showTo(user: Player, backTo: ErrorViewer | null, linear: boolean): void;
  /** browse_to() */
  protected browseTo(user: Player, html: string) {
    const style = "<style>.runtime{background-color:#171717;border:solid 1px #202020;font-family:'Courier New';padding-left:10px;color:#CCCCCC;}.runtime_line{margin-bottom:10px;display:inline-block;}</style>";
    user.openWindow({ id: "holder:error_viewer", kind: "browse", title: "Runtime Viewer", width: 600, height: 400, data: { html: style + html } });
  }
  /** build_header() */
  protected buildHeader(backTo: ErrorViewer | null = null, linear = false) {
    let out = "";
    if (backTo) out += backTo.makeLink("<b>&lt;&lt;&lt;</b>", null, linear);
    return `${out}${this.makeLink("Refresh")}<br><br>`;
  }
  /** make_link() */
  makeLink(linktext: string | null = null, backTo: ErrorViewer | null = null, linear = false): string {
    const args: Record<string, unknown> = { viewruntime: this.id };
    if (backTo) args.viewruntime_backto = backTo.id;
    if (linear) args.viewruntime_linear = 1;
    return `<a ${holderHref(args)}>${linktext ?? this.name}</a>`;
  }
}

class ErrorEntry extends ErrorViewer {
  errorSource: ErrorSource | null = null;
  desc = "";
  usrRef: Mob | null = null;
  usrLoc: Turf | null = null;
  constructor(err: Error, file: string, line: string, usr: Mob | null) {
    super();
    this.name = `<b>[${timeStamp()}]</b> Runtime in <b>${e(file)}</b>, line <b>${e(line)}</b>: <b>${e(err.message)}</b>`;
    // There's probably a better way to do this than non-breaking spaces...
    for (const l of (err.stack ?? "").split("\n").slice(1)) this.desc += `<span class='runtime_line'>${e(l.trim())}</span><br>`;
    if (usr) {
      this.usrRef = usr;
      this.usrLoc = usr.getTurf();
    }
  }
  override showTo(user: Player, backTo: ErrorViewer | null, linear: boolean) {
    if (!backTo) backTo = this.errorSource;
    let html = this.buildHeader(backTo, linear);
    html += `${this.name}<div class='runtime'>${this.desc}</div>`;
    if (this.usrRef) {
      const ref = this.usrRef.id;
      html += `<br><b>usr</b>: <a href='#' data-action='ui' data-ui='vv' data-act='topic' data-p='${e(JSON.stringify(hrefToken({ Vars: ref })))}'>VV</a>`;
      html += ` <a ${holderHref({ adminplayeropts: ref })}>PP</a>`;
      html += ` <a ${holderHref({ adminplayerobservefollow: ref })}>Follow</a>`;
      if (this.usrLoc) {
        html += `<br><b>usr.loc</b>: <a href='#' data-action='ui' data-ui='vv' data-act='topic' data-p='${e(JSON.stringify(hrefToken({ Vars: this.usrLoc.id })))}'>VV</a>`;
        html += ` <a ${holderHref({ adminplayerobservecoodjump: 1, X: this.usrLoc.x, Y: this.usrLoc.y, Z: this.usrLoc.z })}>JMP</a>`;
      }
    }
    this.browseTo(user, html);
  }
}

class ErrorSource extends ErrorViewer {
  errors: ErrorEntry[] = [];
  nextMessageAt = 0;
  constructor(file: string, line: string, err: Error) {
    super();
    this.name = `<b>[${timeStamp()}]</b> Runtime in <b>${e(file)}</b>, line <b>${e(line)}</b>: <b>${e(err.message)}</b>`;
  }
  override showTo(user: Player, backTo: ErrorViewer | null, _linear: boolean) {
    if (!backTo) backTo = errorCache;
    let html = this.buildHeader(backTo);
    for (const entry of this.errors) html += `${entry.makeLink(null, this)}<br>`;
    this.browseTo(user, html);
  }
}

class ErrorCache extends ErrorViewer {
  errors: ErrorEntry[] = [];
  errorSources = new Map<string, ErrorSource>();
  override showTo(user: Player, _backTo: ErrorViewer | null, linear: boolean) {
    let html = this.buildHeader();
    html += `<b>${totalRuntimes}</b> runtimes, <b>${totalRuntimesSkipped}</b> skipped<br><br>`;
    if (!linear) {
      html += `organized | ${this.makeLink("linear", null, true)}<hr>`;
      for (const source of this.errorSources.values()) html += `${source.makeLink(null, this)}<br>`;
    } else {
      html += `${this.makeLink("organized", null)} | linear<hr>`;
      for (const entry of this.errors) html += `${entry.makeLink(null, this, true)}<br>`;
    }
    this.browseTo(user, html);
  }
  /** log_error(): the source is the first frame of the stack, file and line */
  logError(err: Error, usr: Mob | null = null) {
    const frame = (err.stack ?? "").split("\n").find((l) => l.trim().startsWith("at ")) ?? "";
    const m = frame.match(/([^\s(]+\.ts):(\d+):\d+/);
    const file = m ? m[1].replace(/^.*\/server\/src\//, "").replace(/^file:\/\//, "") : "unknown";
    const line = m ? m[2] : "0";
    const erroruid = `${file}${line}`;
    let source = this.errorSources.get(erroruid);
    if (!source) {
      source = new ErrorSource(file, line, err);
      this.errorSources.set(erroruid, source);
    }
    const entry = new ErrorEntry(err, file, line, usr);
    entry.errorSource = source;
    this.errors.push(entry);
    source.errors.push(entry);
  }
}

/** GLOB.error_cache */
export const errorCache = new ErrorCache();
errorCache.name = "Runtimes";

/** world/Error(): count it and keep it */
export function worldError(err: unknown, usr: Mob | null = null) {
  totalRuntimes++;
  errorCache.logError(err instanceof Error ? err : new Error(String(err)), usr);
}

/** Topic()'s viewruntime */
export function viewRuntime(p: Player, href: Record<string, unknown>): boolean {
  if (href.viewruntime === undefined) return false;
  const viewer = viewers.get(Number(href.viewruntime));
  if (!viewer) {
    p.toChat("<span class='warning'>That runtime viewer no longer exists.</span>");
    return true;
  }
  const backTo = href.viewruntime_backto !== undefined ? viewers.get(Number(href.viewruntime_backto)) ?? null : null;
  viewer.showTo(p, backTo, !!href.viewruntime_linear);
  return true;
}

setRuntimeHook((err) => worldError(err));
process.on("uncaughtException", (err) => worldError(err));
process.on("unhandledRejection", (err) => worldError(err));
