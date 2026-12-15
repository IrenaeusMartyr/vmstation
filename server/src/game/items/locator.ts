// The bluespace locator (items/teleportation.dm): the direction and strength of every named beacon and tracking implant
// on the same level
import { dirName, dirTo } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { distance } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { isCentcomLevel } from "../levels";
import { Living } from "../mobs/living";
import { openUI, type UIHost } from "../ui";
import { teleportBeacons } from "./beacon";
import { trackedImplants } from "./implants";

const link = (action: string, label: string) => `<a href='#' data-act='${action}'>${label}</a>`;
const strength = (d: number) => (d < 5 ? "very strong" : d < 10 ? "strong" : d < 20 ? "weak" : "very weak");

export class Locator extends Item implements UIHost {
  override type = "/obj/item/locator";
  /** The last reading, until it's cleared */
  private temp: string | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  uiTitle = () => "Persistent Signal Locator";
  uiAutoUpdate = () => false;

  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiCanUse(user: Mob): boolean {
    return user.holds(this) || (!!this.loc?.isTurf() && distance(this, user) <= 1);
  }
  uiData() {
    if (this.temp) return { html: `${this.temp}<BR><BR>${link("temp", "Clear")}` };
    return { html: `<B>Persistent Signal Locator</B><HR>${link("refresh", "Refresh")}` };
  }
  uiAct(user: Mob, action: string) {
    if (user.stat || user.restrained()) return false;
    const here = user.getTurf();
    if (!here || isCentcomLevel(here.z)) return user.toChat(`${e(this.name)} is malfunctioning.`), false;
    if (action === "refresh") this.temp = this.reading();
    else if (action === "temp") this.temp = null;
    return true;
  }
  private reading(): string {
    const sr = this.getTurf();
    let out = "<B>Persistent Signal Locator</B><HR>";
    if (!sr) return `${out}<B><FONT color='red'>Processing Error:</FONT></B> Unable to locate orbital position.<BR>`;
    const signal = (name: string, at: Atom, farthest: number) => {
      const tr = at.getTurf();
      if (!tr || tr.z !== sr.z) return;
      const d = Math.max(Math.abs(tr.x - sr.x), Math.abs(tr.y - sr.y));
      if (d < farthest) out += `${e(name)}-${d ? dirName(dirTo(sr.x, sr.y, tr.x, tr.y)) : ""}-${strength(d)}<BR>`;
    };
    out += "<B>Beacon Signals:</B><BR>";
    for (const W of teleportBeacons) if (W.renamed) signal(W.name, W, Infinity);
    out += "<B>Implant Signals:</B><BR>";
    for (const W of trackedImplants) if (W.impIn && W.loc instanceof Living && !W.expired(W.loc)) signal(W.impIn.name, W, 20);
    return `${out}<B>You are at [${sr.x},${sr.y},${sr.z}]</B> in orbital coordinates.<BR><BR>${link("refresh", "Refresh")}<BR>`;
  }
}
registerType("/obj/item/locator", Locator);
