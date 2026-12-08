// Newscasters + the station news network. Read the channels, post stories, make your own channel, comment,
// put out a wanted issue (security), censor stuff (security casters), and print a newspaper to swat people with.
// Ported from machinery/newscaster.dm. The Griffon: all the news that's fit to print (and some that isn't)
import { cluwneDenied } from "../cluwne";
import { world } from "../../engine/world";
import { Photo, type Picture } from "../items/camera";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { openUI, updateUIs, registerUI, type UIHost } from "../ui";
import { Human } from "../mobs/human";
import { ACCESS } from "../access";
import { stationTime } from "../util";
import { log, LogCategory } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";

export interface FeedComment {
  author: string;
  body: string;
  time: string;
}
export interface FeedMessage {
  id: number;
  author: string;
  body: string;
  time: string;
  admin: boolean;
  locked: boolean; // No comments
  comments: FeedComment[];
  censorAuthor: boolean;
  censorBody: boolean;
  photo?: Picture | null;
}
export interface FeedChannel {
  name: string;
  author: string;
  locked: boolean; // Only the author can post
  admin: boolean;
  censored: boolean; // D-notice
  censorAuthor: boolean;
  messages: FeedMessage[];
}
const REDACTED = "[REDACTED]";

/** The one station-wide news network (GLOB.news_network) */
export const newsNetwork = {
  channels: [] as FeedChannel[],
  wanted: { active: false, criminal: "", body: "", scannedUser: "", admin: false, photo: null as Picture | null },
  lastAction: 0,
  nextId: 1,
  createChannel(name: string, author: string, locked: boolean, admin = false): FeedChannel {
    const c: FeedChannel = { name, author, locked, admin, censored: false, censorAuthor: false, messages: [] };
    this.channels.push(c);
    this.lastAction++;
    return c;
  },
  submitArticle(body: string, author: string, channelName: string, admin = false, allowComments = true, photo: Picture | null = null) {
    const ch = this.channels.find((c) => c.name === channelName);
    if (!ch) return null;
    const m: FeedMessage = { id: this.nextId++, author, body, time: stationTime(world.time), admin, locked: !allowComments, comments: [], censorAuthor: false, censorBody: false, photo };
    ch.messages.push(m);
    this.lastAction++;
    for (const n of casters) n.newsAlert(channelName);
    return m;
  },
  submitWanted(criminal: string, body: string, scannedUser: string, admin = false, isNew = true, photo: Picture | null = null) {
    Object.assign(this.wanted, { active: true, criminal, body, scannedUser, admin, photo });
    this.lastAction++;
    for (const n of casters) {
      if (isNew) n.newsAlert(null);
      n.updateIcon();
    }
  },
  deleteWanted() {
    Object.assign(this.wanted, { active: false, criminal: "", body: "", scannedUser: "" });
    for (const n of casters) n.updateIcon();
  },
  reset() {
    this.channels.length = 0;
    this.deleteWanted();
    this.createChannel("Station Announcements", "SS13", true);
  },
};
newsNetwork.createChannel("Station Announcements", "SS13", true);
world.events.on("newsArticle", (body: string, author: string, channel: string) => newsNetwork.submitArticle(body, author, channel));

const casters = new Set<Newscaster>();

/** Who's standing at the caster, by their ID. the original scan_user */
function scanUser(user: Mob): string {
  if (user instanceof Human) {
    const id = (user.slots.wear_id as (Item & { getId?: () => { registeredName: string | null; assignment: string | null } | null }) | null)?.getId?.();
    return id ? `${id.registeredName ?? "Unknown"} (${id.assignment ?? "Unknown"})` : "Unknown";
  }
  if (user.isType("/mob/living/silicon")) return `${user.name} (${user.isType("/mob/living/silicon/ai") ? "AI" : "Cyborg"})`;
  return "Unknown";
}

function channelView(c: FeedChannel, censorView: boolean) {
  const hide = c.censored && !censorView;
  return {
    name: c.name,
    author: c.censorAuthor && !censorView ? REDACTED : c.author,
    locked: c.locked,
    censored: c.censored,
    censorAuthor: c.censorAuthor,
    admin: c.admin,
    messages: hide ? [] : c.messages.map((m) => ({
      id: m.id,
      author: m.censorAuthor && !censorView ? REDACTED : m.author,
      body: m.censorBody && !censorView ? REDACTED : m.body,
      time: m.time,
      locked: m.locked,
      censorAuthor: m.censorAuthor,
      censorBody: m.censorBody,
      comments: m.comments,
      hasPhoto: !!m.photo && (!m.censorBody || censorView),
    })),
  };
}

export class Newscaster extends Machinery implements UIHost {
  override type = "/obj/machinery/newscaster";
  /** Initialize(mapload, ndir, building): built from a wall frame */
  building = false;
  paperRemaining = 15;
  securityCaster = false;
  alert = false;
  uiKind = "newscaster";
  uiSize: [number, number] = [480, 520];
  override initialize() {
    super.initialize();
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -32 : 32;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -32 : 32) : 0;
    }
    casters.add(this);
    if (this.isType("/obj/machinery/newscaster/security_unit")) this.securityCaster = true;
    this.updateIcon();
  }
  override qdel() {
    casters.delete(this);
    super.qdel();
  }
  override updateIconState() {
    if (this.stat & (NOPOWER | BROKEN)) this.iconState = "newscaster_off";
    else this.iconState = newsNetwork.wanted.active ? "newscaster_wanted" : "newscaster_normal";
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (!(this.stat & (NOPOWER | BROKEN)) && !newsNetwork.wanted.active && this.alert) o.push({ icon: this.icon, state: "newscaster_alert" });
    const hp = (this.objIntegrity / Math.max(1, this.maxIntegrity)) * 100;
    if (hp < 75) o.push({ icon: this.icon, state: hp >= 50 ? "crack1" : hp >= 25 ? "crack2" : "crack3" });
    return o;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  newsAlert(channel: string | null) {
    if (!this.isOperational()) return;
    if (channel) {
      this.say(`Breaking news from ${channel}!`);
      this.alert = true;
      this.updateIcon();
      this.addTimer(() => {
        this.alert = false;
        this.updateIcon();
      }, 500);
      this.playSound("sound/machines/twobeep_high.ogg", 75, true);
    } else {
      this.say("Attention! Wanted issue distributed!");
      this.playSound("sound/machines/warning-buzzer.ogg", 75, true);
    }
    updateUIs(this);
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/paper") && !item.isType("/obj/item/paper/fluff")) {
      this.paperRemaining++;
      item.qdel();
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  canWanted(user: Mob) {
    return this.securityCaster || user.getAccess().includes(ACCESS.security) || user.hasUnlimitedAccess();
  }

  uiData(user: Mob) {
    const me = scanUser(user);
    return {
      user: me,
      paper: this.paperRemaining,
      security: this.securityCaster,
      canWanted: this.canWanted(user),
      wanted: { ...newsNetwork.wanted, photo: undefined, hasPhoto: !!newsNetwork.wanted.photo },
      heldPhoto: heldPhoto(user)?.name ?? null,
      channels: newsNetwork.channels.map((c) => channelView(c, this.securityCaster)),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (["submit", "comment", "wanted", "createChannel"].includes(action) && cluwneDenied(user, "the newscaster")) return false;
    const me = scanUser(user);
    const text = (k: string, max = 2048) => String(params[k] ?? "").trim().slice(0, max);
    const channel = () => newsNetwork.channels.find((c) => c.name === String(params.channel));
    switch (action) {
      case "createChannel": {
        const name = text("name", 64);
        if (!name || me === "Unknown") return void user.toChat("<span class='warning'>ERROR: Could not submit Feed Channel to Network.</span>");
        if (newsNetwork.channels.some((c) => c.name.toLowerCase() === name.toLowerCase())) return void user.toChat("<span class='warning'>A channel with that name already exists.</span>");
        newsNetwork.createChannel(name, me, !!params.locked);
        SSblackbox.recordFeedback(FeedbackType.Text, "newscaster_channels", 1, name);
        log(LogCategory.Game, `${user.ckey} created news channel "${name}"`);
        return true;
      }
      case "submit": {
        const ch = channel();
        const body = text("body");
        if (!ch || !body || me === "Unknown") return void user.toChat("<span class='warning'>ERROR: Could not submit Feed story to Network.</span>");
        if (ch.locked && ch.author !== me) return void user.toChat("<span class='warning'>That channel is locked by its owner.</span>");
        if (ch.censored) return void user.toChat("<span class='warning'>That channel is under a D-Notice.</span>");
        newsNetwork.submitArticle(body, me, ch.name, false, params.comments !== false, params.photo ? heldPhoto(user)?.picture ?? null : null);
        SSblackbox.recordFeedback(FeedbackType.Amount, "newscaster_stories", 1);
        log(LogCategory.Game, `${user.ckey} posted to news channel "${ch.name}": ${body}`);
        return true;
      }
      case "comment": {
        const ch = channel();
        const m = ch?.messages.find((x) => x.id === Number(params.id));
        const body = text("body", 512);
        if (!m || m.locked || !body || me === "Unknown") return false;
        m.comments.push({ author: me, body, time: stationTime(world.time) });
        return true;
      }
      case "wanted": {
        if (!this.canWanted(user)) return false;
        const criminal = text("criminal", 64);
        const body = text("body");
        if (!criminal || !body) return false;
        const isNew = !newsNetwork.wanted.active;
        newsNetwork.submitWanted(criminal, body, me, false, isNew, params.photo ? heldPhoto(user)?.picture ?? null : null);
        log(LogCategory.Game, `${user.ckey} issued a wanted notice for ${criminal}`);
        return true;
      }
      case "viewphoto": {
        const pic = params.wanted ? newsNetwork.wanted.photo : channel()?.messages.find((x) => x.id === Number(params.id))?.photo;
        if (!pic) return false;
        user.client?.openWindow({ id: `newsphoto${this.id}`, kind: "photo", title: "Photo", width: Math.max(220, pic.w * 64 + 30), height: pic.h * 64 + 110, data: { picture: pic } });
        return false;
      }
      case "clearWanted":
        if (!this.canWanted(user)) return false;
        newsNetwork.deleteWanted();
        return true;
      case "censor": {
        if (!this.securityCaster) return false;
        const ch = channel();
        if (!ch) return false;
        const what = String(params.what);
        if (what === "dnotice") ch.censored = !ch.censored;
        else if (what === "channelAuthor") ch.censorAuthor = !ch.censorAuthor;
        else {
          const m = ch.messages.find((x) => x.id === Number(params.id));
          if (!m) return false;
          if (what === "author") m.censorAuthor = !m.censorAuthor;
          else if (what === "body") m.censorBody = !m.censorBody;
        }
        return true;
      }
      case "print":
        if (this.paperRemaining <= 0) return void user.toChat("<span class='warning'>The newscaster is out of paper.</span>");
        this.paperRemaining--;
        SSblackbox.recordFeedback(FeedbackType.Amount, "newspapers_printed", 1);
        world.spawn<Newspaper>("/obj/item/newspaper", this.getTurf()).fill();
        this.playSound("sound/items/poster_being_created.ogg", 30, true);
        return true;
    }
    return false;
  }
}

/** Original: the photo you're holding gets scanned into the story */
function heldPhoto(user: Mob): Photo | null {
  return (user.held.find((i) => i instanceof Photo && !!i.picture) as Photo | undefined) ?? null;
}

/** A printed copy of the network as it was when you printed it */
export class Newspaper extends Item {
  override type = "/obj/item/newspaper";
  content: ReturnType<typeof channelView>[] = [];
  wanted: typeof newsNetwork.wanted | null = null;
  scribble = "";
  fill() {
    this.content = newsNetwork.channels.map((c) => channelView(c, false));
    this.wanted = newsNetwork.wanted.active ? { ...newsNetwork.wanted } : null;
  }
  override attackSelf(user: Mob) {
    const e = escapeHtml;
    let html = "<div style='text-align:center'><h2>The Griffon</h2><div class='dim'>Nanotrasen-standard newspaper, for use on Nanotrasen(C) Space Facilities only.</div></div><hr>";
    if (this.wanted) html += `<div style='border:2px solid #c00;padding:4px'><b style='color:#c00'>WANTED: ${e(this.wanted.criminal)}</b><br>${e(this.wanted.body)}<br><i>Issued by ${e(this.wanted.scannedUser)}</i></div><hr>`;
    const withNews = this.content.filter((c) => c.messages.length);
    if (!withNews.length) html += "<i>Other than the title, the rest of the newspaper is unprinted...</i>";
    for (const c of withNews) {
      html += `<h3>${e(c.name)}</h3><div class='dim'>[created by: ${e(c.author)}]</div>`;
      for (const m of c.messages) html += `<p>-${e(m.body)}<br><span class='dim'>[Story by ${e(m.author)} - ${e(m.time)}]</span></p>`;
    }
    if (this.scribble) html += `<hr><i>There is a small scribble near the end of this page... It reads: "${e(this.scribble)}"</i>`;
    user.client?.openWindow({ id: `newspaper${this.id}`, kind: "html", title: "The Griffon", width: 420, height: 520, data: { html } });
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `scribble${this.id}`, kind: "textinput", title: "Scribble", width: 300, height: 180, data: { ui: "newspaper", action: "scribble", arg: "text", extra: { n: this.id }, prompt: "Write something:", maxLength: 200 } });
      return true;
    }
    return super.attackBy(item, user);
  }
}

registerUI("newspaper", (p, _a, params) => {
  const n = world.get(Number(params.n));
  if (n instanceof Newspaper && p.mob && (p.mob.isHolding(n) || p.mob.adjacent(n))) n.scribble = String(params.text ?? "").slice(0, 200);
});


registerType("/obj/machinery/newscaster", Newscaster);
registerType("/obj/item/newspaper", Newspaper);
