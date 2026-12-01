// Locked storage: lockboxes (storage/lockbox.dm) that open for an ID with the right access, medal boxes that show their
// medals when open, and the keypad-locked secure briefcases and wall safes (storage/secure.dm). Set a five digit code
// the first time, punch it in to open, R to lock again. Unscrew the panel and pulse it with a multitool to wipe the code
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Storage } from "./storage";
import { registerUI } from "../ui";

const e = escapeHtml;
const idOf = (i: Item) => (i as Item & { getId?(): unknown }).getId?.() ?? null;

/** set_locked(): locking it shuts everyone out */
function setLocked(s: Storage, locked: boolean) {
  s.locked = locked;
  if (locked) for (const m of [...s.viewers]) s.closeStorage(m);
}

export class Lockbox extends Storage {
  override type = "/obj/item/storage/lockbox";
  broken = false;
  open = false;
  iconLocked = "lockbox+l";
  iconClosed = "lockbox";
  iconBroken = "lockbox+b";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.iconLocked = String(v.iconLocked ?? this.iconLocked);
    this.iconClosed = String(v.iconClosed ?? this.iconClosed);
    this.iconBroken = String(v.iconBroken ?? this.iconBroken);
    this.locked = true;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.broken ? this.iconBroken : this.locked ? this.iconLocked : this.iconClosed;
  }
  override attackBy(item: Item, user: Mob) {
    if (idOf(item)) {
      if (this.broken) {
        user.toChat("<span class='danger'>It appears to be broken.</span>");
        return true;
      }
      if (!this.allowed(user)) {
        user.toChat("<span class='danger'>Access Denied.</span>");
        return true;
      }
      setLocked(this, !this.locked);
      this.updateIcon();
      user.toChat(`<span class='danger'>You ${this.locked ? "lock" : "unlock"} the ${e(this.name)}!</span>`);
      return true;
    }
    if (this.locked) {
      user.toChat("<span class='danger'>It's locked!</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.broken) return false;
    this.broken = true;
    setLocked(this, false);
    this.desc += "It appears to be broken.";
    this.updateIcon();
    if (user) this.visibleMessage(`<span class='warning'>\\The ${e(this.name)} has been broken by ${e(user.name)} with an electromagnetic card!</span>`);
    return true;
  }
}

/** Medal boxes: alt-click to flip the lid, and the medals sit in a row inside */
export class MedalBox extends Lockbox {
  override type = "/obj/item/storage/lockbox/medal";
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.locked) l.push(`<span class='notice'>Alt-click to ${this.open ? "close" : "open"} it.</span>`);
    return l;
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && !user.holds(this)) return false;
    if (!this.locked) {
      this.open = !this.open;
      this.updateIcon();
    }
    return super.altClick(user);
  }
  override updateIconState() {
    if (this.locked) {
      this.iconState = "medalbox+l";
      this.open = false;
      return;
    }
    this.iconState = `medalbox${this.open ? "open" : ""}${this.broken ? "+b" : ""}`;
  }
  override buildOverlays(): Overlay[] {
    if (this.locked || !this.open) return [];
    return this.contents.map((m, i0) => {
      const i = i0 + 1;
      let px = 0;
      let py = 0;
      if (i > 1 && i <= 5) px = (i - 1) * 3;
      else if (i > 5) {
        py = -7;
        px = -2 + (i - 6) * 3;
      }
      return { icon: "icons/obj/storage", state: String(resolvedVars(m.type).medaltype ?? "medal"), layer: 0.1 + i / 100, px, py };
    });
  }
  override entered(...a: Parameters<Storage["entered"]>) {
    super.entered(...a);
    this.updateIcon();
  }
  override exited(...a: Parameters<Storage["exited"]>) {
    super.exited(...a);
    this.updateIcon();
  }
}

// ---- secure briefcases and safes ----
export class SecureStorage extends Storage {
  override type = "/obj/item/storage/secure";
  iconOpened = "secure0";
  code = "";
  lCode: string | null = null;
  lSet = false;
  lSetshort = false;
  lHacking = false;
  /** The service panel */
  open = false;
  override initialize() {
    super.initialize();
    this.iconOpened = String(resolvedVars(this.type).iconOpened ?? this.iconOpened);
    this.locked = true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`The service panel is currently <b>${this.open ? "unscrewed" : "screwed shut"}</b>.`);
    return l;
  }
  override buildOverlays(): Overlay[] {
    return this.locked ? [] : [{ icon: this.icon, state: this.iconOpened, layer: 0.1 }];
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.locked) return super.attackBy(item, user);
    void this.tamper(item, user);
    return true;
  }
  /** The locked attackby(): the service panel and the memory wires */
  async tamper(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      if (await user.doAfter(20, this)) {
        this.open = !this.open;
        item.playSound("sound/items/screwdriver.ogg", 50, true);
        user.toChat(`<span class='notice'>You ${this.open ? "open" : "close"} the service panel.</span>`);
      }
      return;
    }
    if (item.isTool("wirecutters")) user.toChat(`<span class='danger'>${e(this.name)} is protected from this sort of tampering, yet it appears the internal memory wires can still be <b>pulsed</b>.</span>`);
    if (item.isTool("multitool") && !this.lHacking) {
      if (!this.open) {
        user.toChat("<span class='warning'>You must <b>unscrew</b> the service panel before you can pulse the wiring!</span>");
        return;
      }
      user.toChat("<span class='danger'>Now attempting to reset internal memory, please hold.</span>");
      this.lHacking = true;
      if (await user.doAfter(400, this)) {
        user.toChat("<span class='danger'>Internal memory reset - lock has been disengaged.</span>");
        this.lSet = false;
      }
      this.lHacking = false;
    }
  }
  override attackSelf(user: Mob) {
    this.showKeypad(user);
  }
  keypadHtml() {
    let dat = `<tt><b>${e(this.name)}</b><br>\n\nLock Status: ${this.locked ? "LOCKED" : "UNLOCKED"}`;
    if (!this.lSet && !this.lSetshort) dat += "<p>\n<b>5-DIGIT PASSCODE NOT SET.<br>ENTER NEW PASSCODE.</b>";
    if (this.lSetshort) dat += "<p>\n<font color=red><b>ALERT: MEMORY SYSTEM ERROR - 6040 201</b></font>";
    const message = this.locked ? e(this.code ?? "") : "*****";
    const key = (k: string) => `<a href='#' data-act='type' data-p='${e(JSON.stringify({ src: this.id, key: k }))}'>${k}</a>`;
    dat += `<hr>\n>${message}<br>\n${key("1")}-${key("2")}-${key("3")}<br>\n${key("4")}-${key("5")}-${key("6")}<br>\n${key("7")}-${key("8")}-${key("9")}<br>\n${key("R")}-${key("0")}-${key("E")}<br>\n</tt>`;
    return dat;
  }
  showKeypad(user: Mob) {
    user.client?.openWindow({ id: `caselock:${this.id}`, kind: "browse", title: this.name, width: 300, height: 280, data: { html: this.keypadHtml() } });
  }
  /** Topic(): a key pressed */
  press(user: Mob, key: string) {
    if (user.incapacitated() || user.restrained() || (!user.adjacent(this) && !user.holds(this))) return;
    if (key === "E") {
      if (!this.lSet && this.code.length === 5 && !this.lSetshort && this.code !== "ERROR") {
        this.lCode = this.code;
        this.lSet = true;
      } else if (this.code === this.lCode && this.lSet) {
        setLocked(this, false);
        this.code = "";
      } else this.code = "ERROR";
    } else if (key === "R" && !this.lSetshort) {
      setLocked(this, true);
      this.code = "";
    } else if (/^[0-9]$/.test(key)) {
      this.code = (this.code === "ERROR" ? "" : this.code) + key;
      if (this.code.length > 5) this.code = "ERROR";
    }
    this.updateIcon();
    this.showKeypad(user);
  }
}

export class SecureSafe extends SecureStorage {
  override type = "/obj/item/storage/secure/safe";
  /** attack_hand(): a safe on the wall opens its keypad rather than coming off */
  override attackHand(user: Mob) {
    if (!this.locked && user.adjacent(this)) {
      this.rustle();
      this.openStorage(user);
      return true;
    }
    this.attackSelf(user);
    return true;
  }
}

registerUI("caselock", (p, _action, params) => {
  const s = world.get(Number(params.src));
  if (p.mob && s instanceof SecureStorage) s.press(p.mob, String(params.key));
});

registerType("/obj/item/storage/lockbox", Lockbox);
registerType("/obj/item/storage/lockbox/medal", MedalBox);
registerType("/obj/item/storage/secure", SecureStorage);
registerType("/obj/item/storage/secure/safe", SecureSafe);
