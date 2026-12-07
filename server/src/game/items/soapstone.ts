// The soapstone and engraved messages, from modules/library/soapstone.dm and SSpersistence's chisel messages.
// Engrave a message on a station floor or wall and it stays for future shifts; others can like or dislike it, and
// a soapstone erases it (refunding the use if it was yours). Saved per map in server/data/runtime.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { SSmapping } from "../map_config";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { DATA } from "../../config";
import { Structure } from "../objects/structures";
import { R_ADMIN } from "../../admin/rights";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import { readJson } from "../../util/json";
import { log, LogCategory } from "../../log";

/** good_chisel_message_location(): a floor or a wall */
export const goodChiselLocation = (t: Turf | null) => !!t && (t.isType("/turf/open/floor") || t.isType("/turf/closed/wall"));

interface Packed {
  hidden_message: string;
  creator_name: string;
  creator_key: string;
  realdate: number;
  map: string;
  x: number;
  y: number;
  z: number;
  like_keys: string[];
  dislike_keys: string[];
}
const mapName = () => SSmapping.config.mapName;
const saveFile = () => path.join(DATA, `runtime/chisel_messages_${mapName()}.json`);
/** messages erased or destroyed this round that still persist (SaveChiselMessage) */
const savedMessages: Packed[] = [];

export class ChiselMessage extends Structure implements UIHost {
  override type = "/obj/structure/chisel_message";
  override density = false;
  hiddenMessage = "";
  creatorKey = "";
  creatorName = "";
  realdate = 0;
  persists = true;
  likeKeys: string[] = [];
  dislikeKeys: string[] = [];
  originalTurf: Turf | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [600, 300];
  override initialize() {
    super.initialize();
    this.originalTurf = this.getTurf();
    if (!goodChiselLocation(this.originalTurf)) {
      this.persists = false;
      this.qdel();
    }
  }
  register(user: Mob, message: string) {
    this.hiddenMessage = message;
    this.creatorName = (user as Mob & { realName?: string }).realName ?? user.name;
    this.creatorKey = user.ckey ?? "";
    this.realdate = Date.now();
    this.updateIcon();
  }
  override updateIconState() {
    // the colour comes from the message's hash
    const c = `#${crypto.createHash("md5").update(this.hiddenMessage).digest("hex").slice(0, 6)}`;
    this.color = c;
    this.lightColor = c;
    this.lightRange = 1;
  }
  pack(): Packed {
    const t = this.originalTurf ?? this.getTurf()!;
    return { hidden_message: this.hiddenMessage, creator_name: this.creatorName, creator_key: this.creatorKey, realdate: this.realdate, map: mapName(), x: t.x, y: t.y, z: t.z, like_keys: [...this.likeKeys], dislike_keys: [...this.dislikeKeys] };
  }
  unpack(d: Packed) {
    this.hiddenMessage = String(d.hidden_message ?? "");
    this.creatorName = String(d.creator_name ?? "");
    this.creatorKey = String(d.creator_key ?? "");
    this.realdate = Number(d.realdate ?? 0);
    this.likeKeys = Array.isArray(d.like_keys) ? d.like_keys : [];
    this.dislikeKeys = Array.isArray(d.dislike_keys) ? d.dislike_keys : [];
    const t = world.turfAt(d.x, d.y, d.z);
    if (t) this.forceMove(t);
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    openUI(user, this);
    return l;
  }
  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    const ck = user.ckey ?? "";
    const link = (label: string, act: string, on: boolean) => (on ? `<span class='linkOn'>${label}</span>` : `<a href='#' data-act='${act}'>${label}</a>`);
    let html = `<div class='statusDisplay'><i>${e(this.hiddenMessage)}</i><br><br>Engraved on ${new Date(this.realdate || Date.now()).toISOString().slice(0, 19).replace("T", " ")}</div>`;
    html += `<div>${this.likeKeys.length} likes, ${this.dislikeKeys.length} dislikes</div>`;
    if (ck !== this.creatorKey) html += link("Like", "like", this.likeKeys.includes(ck)) + " " + link("Neutral", "neutral", !this.likeKeys.includes(ck) && !this.dislikeKeys.includes(ck)) + " " + link("Dislike", "dislike", this.dislikeKeys.includes(ck));
    if (user.client?.checkRights(R_ADMIN)) html += `<div class='statusDisplay'>Creator: ${e(this.creatorName)} (${e(this.creatorKey)}) <a href='#' data-act='delete'>Delete</a></div>`;
    return { html };
  }
  uiCanUse() {
    return true;
  }
  uiAct(user: Mob, action: string) {
    const ck = user.ckey ?? "";
    const creator = ck === this.creatorKey;
    if (action === "like" || action === "dislike" || action === "neutral") {
      if (creator) return false;
      this.likeKeys = this.likeKeys.filter((k) => k !== ck);
      this.dislikeKeys = this.dislikeKeys.filter((k) => k !== ck);
      if (action === "like") this.likeKeys.push(ck);
      if (action === "dislike") this.dislikeKeys.push(ck);
      updateUIs(this);
      return true;
    }
    if (action === "delete" && user.client?.checkRights(R_ADMIN)) {
      this.persists = false;
      log(LogCategory.Admin, `${ck} deleted an engraved message by ${this.creatorKey}: "${this.hiddenMessage}"`);
      this.qdel();
      return true;
    }
    return false;
  }
  override destroy() {
    if (this.persists && this.hiddenMessage) savedMessages.push(this.pack());
    super.destroy();
  }
}

export class Soapstone extends Item {
  override type = "/obj/item/soapstone";
  toolSpeed = 50;
  remainingUses = 3;
  override initialize() {
    super.initialize();
    if (this.type === "/obj/item/soapstone/infinite") this.remainingUses = -1;
    if (this.type === "/obj/item/soapstone/empty") this.remainingUses = 0;
    this.checkName();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.remainingUses !== -1) l.push(`It has ${this.remainingUses} uses left.`);
    return l;
  }
  canUse() {
    return this.remainingUses === -1 || this.remainingUses >= 0;
  }
  removeUse() {
    if (this.remainingUses <= 0) return;
    this.remainingUses--;
    this.checkName();
  }
  refundUse() {
    if (this.remainingUses === -1) return;
    this.remainingUses++;
    this.checkName();
  }
  checkName() {
    const base = String(initial(this.type, "name") ?? "soapstone");
    this.name = this.remainingUses ? base : `dull ${base}`;
  }
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const t = target.getTurf();
    const existing = t?.contents.find((c): c is ChiselMessage => c instanceof ChiselMessage) ?? null;
    if (!this.remainingUses && !existing) return user.toChat(`<span class='warning'>${e(this.name)} is too worn out to use.</span>`);
    if (!goodChiselLocation(t)) return user.toChat(`<span class='warning'>It's not appropriate to engrave on ${e(t?.name ?? "that")}.</span>`);
    if (existing) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts erasing ${e(existing.name)}.</span>`, `<span class='notice'>You start erasing ${e(existing.name)}.</span>`, "<span class='italics'>You hear a chipping sound.</span>");
      this.playSound("sound/items/gavel.ogg", 50, true);
      if (!(await user.doAfter(this.toolSpeed, existing))) return;
      const mine = existing.creatorKey === user.ckey;
      user.visibleMessage(`<span class='notice'>${e(user.name)} erases ${e(existing.name)}.</span>`, `<span class='notice'>You erase ${e(existing.name)}${mine ? ", refunding a use" : ""}.</span>`);
      existing.persists = false;
      existing.qdel();
      this.playSound("sound/items/gavel.ogg", 50, true);
      if (mine) this.refundUse();
      return;
    }
    user.client?.openWindow({ id: `textinput:soapstone${this.id}`, kind: "textinput", title: "Leave a message", width: 340, height: 180, data: { ui: "soapstone", action: "engrave", arg: "text", extra: { stone: this.id, x: t!.x, y: t!.y, z: t!.z }, prompt: "What would you like to engrave?", maxLength: 256 } });
  }
  async engrave(user: Mob, t: Turf, message: string) {
    if (!message) return user.toChat("<span class='notice'>You decide not to engrave anything.</span>");
    if (!user.adjacent(t) && t.contents.some((c) => c instanceof ChiselMessage)) return user.toChat("<span class='warning'>Someone wrote here before you chose! Find another spot.</span>");
    this.playSound("sound/items/gavel.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts engraving a message into ${e(t.name)}...</span>`, `<span class='notice'>You start engraving a message into ${e(t.name)}...</span>`, "<span class='italics'>You hear a chipping sound.</span>");
    if (!this.canUse() || !(await user.doAfter(this.toolSpeed, t)) || !this.canUse()) return;
    if (t.contents.some((c) => c instanceof ChiselMessage)) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} leaves a message for future spacemen!</span>`, `<span class='notice'>You engrave a message into ${e(t.name)}!</span>`, "<span class='italics'>You hear a chipping sound.</span>");
    this.playSound("sound/items/gavel.ogg", 50, true);
    const m = world.spawn<ChiselMessage>("/obj/structure/chisel_message", t);
    m.register(user, message);
    this.removeUse();
    log(LogCategory.Game, `${user.ckey} engraved "${message}" at ${t.x},${t.y},${t.z}`);
  }
}
registerUI("soapstone", (p, _action, params) => {
  const s = world.get(Number(params.stone));
  const t = world.turfAt(Number(params.x), Number(params.y), Number(params.z));
  if (!(s instanceof Soapstone) || !t || !p.mob || !p.mob.holds(s)) return;
  void s.engrave(p.mob, t, String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 256));
});

/** LoadChiselMessages(): put back what was engraved on this map in earlier rounds */
export function loadChiselMessages() {
  let data: Packed[] = [];
  try {
    data = (readJson(saveFile()) as { data?: Packed[] }).data ?? [];
  } catch {
    return 0;
  }
  let n = 0;
  for (const item of data) {
    if (!item || !item.x || !item.y || !item.z) continue;
    const t = world.turfAt(item.x, item.y, item.z);
    if (!t || t.contents.some((c) => c instanceof ChiselMessage)) continue;
    const m = world.spawn<ChiselMessage>("/obj/structure/chisel_message", t);
    if (!m.destroyed) {
      m.unpack(item);
      n++;
    }
  }
  return n;
}
/** CollectChiselMessages(): everything still on the map, plus what was saved as it went */
world.events.on("roundEnd", () => {
  if (process.env.VMSTATION_ENV === "testing") return;
  const out = [...savedMessages];
  for (const m of [...world.instancesOf(ChiselMessage)]) if (!m.destroyed && m.persists) out.push(m.pack());
  try {
    fs.mkdirSync(path.dirname(saveFile()), { recursive: true });
    fs.writeFileSync(saveFile(), JSON.stringify({ data: out }));
    log(LogCategory.Game, `Saved ${out.length} engraved messages on map ${mapName()}`);
  } catch (err) {
    log(LogCategory.Game, `couldn't save engraved messages: ${err}`);
  }
});

registerType("/obj/structure/chisel_message", ChiselMessage);
registerType("/obj/item/soapstone", Soapstone);
