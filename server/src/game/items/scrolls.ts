// The scroll of teleportation (game/objects/items/scrolls.dm): a wizard's way around the station. Each use asks for a
// station area and sends the reader to a clear spot in it, in a puff of smoke, by do_teleport on the magic channel.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { teleportLocs } from "../../engine/area";
import { Human, isBlockedTurf } from "../mobs/human";
import { SmokeSpread } from "../effects/smoke";
import { doTeleport, TELEPORT_CHANNEL_MAGIC } from "../effects/teleport";
import { prompts } from "../input";
import { registerUI } from "../ui";
import { pick } from "../util";

export class TeleportationScroll extends Item {
  override type = "/obj/item/teleportation_scroll";
  uses = 4;

  override attackSelf(user: Mob) {
    let dat = "<B>Teleportation Scroll:</B><BR>";
    dat += `Number of uses: ${this.uses}<BR>`;
    dat += "<HR>";
    dat += "<B>Four uses, use them wisely:</B><BR>";
    dat += `<a href='#' data-act='teleport' data-p='${JSON.stringify({ src: this.id })}'>Teleport</a><BR>`;
    dat += "Kind regards,<br>Wizards Federation<br><br>P.S. Don't forget to bring your gear, you'll need it to cast most spells.<HR>";
    user.client?.openWindow({ id: "scroll", kind: "browse", title: this.name, width: 400, height: 300, data: { html: dat } });
  }

  /** Topic(): the Teleport link */
  async read(user: Mob): Promise<void> {
    if (user.stat || user.restrained() || this.loc !== user || !(user instanceof Human)) {
      return;
    }
    if (user.isHolding(this) && this.uses) {
      await this.teleportScroll(user);
    }
    this.attackSelf(user);
  }

  /** teleportscroll() */
  private async teleportScroll(user: Mob): Promise<void> {
    const locs = teleportLocs();
    const A = await prompts.choose(user, "Area to jump to", [...locs.keys()]);
    if (this.destroyed || !user.isHolding(this) || user.incapacitated() || !A || !this.uses) {
      return;
    }
    const thearea = locs.get(A);
    if (!thearea) {
      return;
    }
    const smoke = new SmokeSpread().setUp(2, user.loc);
    smoke.attach(user);
    smoke.start();
    const L = thearea.turfs.filter((T) => !isBlockedTurf(T));
    if (!L.length) {
      user.toChat("The spell matrix was unable to locate a suitable teleport destination for an unknown reason. Sorry.");
      return;
    }
    if (doTeleport(user, pick(L), { forceMove: true, channel: TELEPORT_CHANNEL_MAGIC, forced: true })) {
      smoke.start();
      this.uses--;
    } else {
      user.toChat("The spell matrix was disrupted by something near the destination.");
    }
  }
}

registerUI("scroll", (p, _action, params) => {
  const s = world.get(Number(params.src));
  if (p.mob && s instanceof TeleportationScroll) {
    void s.read(p.mob);
  }
});

registerType("/obj/item/teleportation_scroll", TeleportationScroll);
