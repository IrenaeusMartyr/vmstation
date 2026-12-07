// Blood cult runes. Ported from modules/antagonists/cult/runes.dm and the ritual dagger.
//
// Scribe runes in your own blood with the ritual dagger. Each needs enough cultists standing around it to invoke:
// Offer (convert, or sacrifice into a soulstone), Empower (prepare blood magic), Teleport (to another teleport rune
// by its keyword), Revive (a dead cultist, one per sacrifice), Barrier (an invisible wall, spreading to nearby
// barrier runes), Summon Cultist, Boil Blood, Spirit Realm (manifest a ghost as a cult servant, or ascend yourself),
// Apocalypse (burn out a summoning site for chaos), and Nar'Sie. The dagger or a null rod erases them
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Mob } from "../../engine/mob";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { isMiningLevel } from "../levels";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Effect } from "../effects/effects";
import { Human, isBlockedTurf } from "../mobs/human";
import { Living } from "../mobs/living";
import { Observer, ghostize, INVISIBILITY_OBSERVER } from "../mobs/observer";
import { englishList } from "../util";
import { SacrificeObjective, addCultist, cultTeamOf, isCultist, makeCultist } from "./cult";
import { mindOf } from "../mind";
import { CultSpiritComm, GhostMark } from "./cult_comms";
import type { Area } from "../../engine/area";
import { Soulstone } from "./constructs";
import { CultBlade } from "./cult_items";
import { equipOutfit } from "../jobs";
import { pollGhosts } from "../ghost_poll";
import { registerUI } from "../ui";
import { priorityAnnounce, messageAdmins } from "../announce";
import { empulse } from "../explosion";
import { SSevents } from "../events/events";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const COLORS = { red: "#FF0000", offer: "#FFFFFF", darkred: "#7D1717", mediumred: "#C80000", burntorange: "#CC5500", teleport: "#551A8B", talisman: "#9F003A", summon: "#00FF00" };

interface RuneDef {
  id: string;
  name: string;
  desc: string;
  invocation: string;
  icon: string;
  color: string;
  cultists: number;
  cultistsText?: string;
  scribeDelay?: number;
  scribeDamage?: number;
  invokeDamage?: number;
  big?: boolean;
  keyword?: boolean;
}
export const RUNE_DEFS: RuneDef[] = [
  { id: "convert", name: "Offer", desc: "offers a noncultist above it to Nar'Sie, either converting them or sacrificing them.", invocation: "Mah'weyh pleggh at e'ntrath!", icon: "3", color: COLORS.offer, cultists: 1, cultistsText: "2 for conversion, 3 for living sacrifices and sacrifice targets." },
  { id: "empower", name: "Empower", desc: "allows cultists to prepare greater amounts of blood magic at far less of a cost.", invocation: "H'drak v'loso, mir'kanas verbot!", icon: "3", color: COLORS.talisman, cultists: 1 },
  { id: "teleport", name: "Teleport", desc: "warps everything above it to another chosen teleport rune.", invocation: "Sas'so c'arta forbici!", icon: "2", color: COLORS.teleport, cultists: 1, keyword: true },
  { id: "raise_dead", name: "Revive", desc: "requires a dead, mindless, or inactive cultist placed upon the rune. Provided there have been sufficient sacrifices, they will be given a new life.", invocation: "Pasnar val'keriam usinar. Savrae ines amutan. Yam'toth remium il'tarat!", icon: "1", color: COLORS.mediumred, cultists: 1 },
  { id: "wall", name: "Barrier", desc: "when invoked, makes a temporary invisible wall to block passage. Can be invoked again to reverse this.", invocation: "Khari'd! Eske'te tannin!", icon: "4", color: COLORS.darkred, cultists: 1 },
  { id: "summon", name: "Summon Cultist", desc: "summons a single cultist to the rune. Requires 2 invokers.", invocation: "N'ath reth sh'yro eth d'rekkathnor!", icon: "3", color: COLORS.summon, cultists: 2, invokeDamage: 10 },
  { id: "blood_boil", name: "Boil Blood", desc: "boils the blood of non-believers who can see the rune, rapidly dealing extreme amounts of damage. Requires 3 invokers.", invocation: "Dedo ol'btoh!", icon: "4", color: COLORS.burntorange, cultists: 3, invokeDamage: 10 },
  { id: "manifest", name: "Spirit Realm", desc: "manifests a spirit servant of the Geometer and allows you to ascend as a spirit yourself. The invoker must not move from atop the rune, and will take damage for each summoned spirit.", invocation: "Gal'h'rfikk harfrandid mud'gib!", icon: "7", color: COLORS.darkred, cultists: 1, invokeDamage: 10 },
  { id: "apocalypse", name: "Apocalypse", desc: "a harbinger of the end times. Grows in strength with the cult's desperation - but at the risk of... side effects.", invocation: "Ta'gh fara'qha fel d'amar det!", icon: "apoc", color: COLORS.darkred, cultists: 3, scribeDelay: 100, big: true },
  { id: "narsie", name: "Nar'Sie", desc: "tears apart dimensional barriers, calling forth the Geometer. Requires 9 invokers.", invocation: "TOK-LYR RQA-NAP G'OLT-ULOFT!!", icon: "rune_large", color: COLORS.darkred, cultists: 9, scribeDelay: 500, scribeDamage: 40.1, big: true },
];
const def = (id: string) => RUNE_DEFS.find((d) => d.id === id) ?? null;

export class Rune extends Effect {
  override type = "/obj/effect/rune";
  kind = "malformed";
  keyword = "";
  inUse = false;
  /** Barrier runes */
  recharging = false;
  densityTimer: ReturnType<typeof setTimeout> | null = null;
  ghosts = 0;
  /** Conceal Presence: hidden runes are only visible to ghosts (drawn faint so they can tell) */
  conceal() {
    if (this.kind === "narsie" || this.invisibility) return; // You can't hide this, and you wouldn't want to
    this.visibleMessage(`<span class='danger'>${e(this.name)} fades away.</span>`);
    this.invisibility = INVISIBILITY_OBSERVER;
    this.alpha = 100;
  }
  reveal() {
    if (!this.invisibility) return;
    this.invisibility = 0;
    this.visibleMessage(`<span class='danger'>${e(this.name)} suddenly appears!</span>`);
    this.alpha = 255;
  }
  setup(kind: string, keyword = "") {
    this.kind = kind;
    this.keyword = keyword;
    const d = def(kind);
    if (d) {
      this.iconState = d.icon;
      this.color = d.color;
      if (d.big) {
        this.icon = "icons/effects/96x96.dmi";
        this.pixelX = this.pixelY = -32;
      }
    } else {
      // A malformed rune: random scribbles
      this.iconState = String(1 + Math.floor(Math.random() * 7));
      this.color = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`;
    }
  }
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/rune.dmi";
    this.color = COLORS.red;
    this.layer = 2.54;
  }
  cultistName() {
    return def(this.kind)?.name ?? "malformed rune";
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    const d = def(this.kind);
    if (isCultist(user) || user instanceof Observer || (user as Living).stat === Stat.Dead) {
      out.push(`<b>Name:</b> ${e(this.cultistName())}\n<b>Effects:</b> ${e(d ? d.desc[0].toUpperCase() + d.desc.slice(1) : "A senseless rune written in gibberish. No good can come from invoking this.")}\n<b>Required Acolytes:</b> ${e(d?.cultistsText ?? String(d?.cultists ?? 1))}`);
      if (d?.keyword && this.keyword) out.push(`<b>Keyword:</b> ${e(this.keyword)}`);
      if (this.kind === "raise_dead") out.push(`<b>Revives Remaining:</b> ${Math.floor((sacrificed.length - revivesUsed) / SOULS_TO_REVIVE)}`);
    }
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/melee/cultblade/dagger") && isCultist(user)) {
      user.client?.sendSound({ file: "sound/items/sheath", volume: 50 });
      void user.doAfter(this.kind === "narsie" ? 50 : 15, this).then((ok) => {
        if (!ok || this.destroyed) return;
        user.toChat(`<span class='notice'>You carefully erase the ${e(this.cultistName().toLowerCase())} rune.</span>`);
        if (this.kind === "narsie") messageAdmins(`${e(user.ckey ?? "?")} erased a Nar'Sie rune`);
        this.qdel();
      });
      return true;
    }
    if (item.isType("/obj/item/nullrod")) {
      user.say("BEGONE FOUL MAGIKS!!");
      user.toChat(`<span class='danger'>You disrupt the magic of ${e(this.name)} with ${e(item.name)}.</span>`);
      if (this.kind === "narsie") messageAdmins(`${e(user.ckey ?? "?")} erased a Nar'Sie rune with a null rod`);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    // A concealed rune can't be touched until it's revealed
    if (this.invisibility) return false;
    if (!isCultist(user)) {
      user.toChat(`<span class='warning'>You aren't able to understand the words of ${e(this.name)}.</span>`);
      return true;
    }
    if (!(user instanceof Living)) return true;
    const invokers = this.canInvoke(user);
    const need = def(this.kind)?.cultists ?? 1;
    if (invokers.length >= need) void this.invoke(invokers);
    else {
      user.toChat(`<span class='danger'>You need ${need - invokers.length} more adjacent cultists to use this rune in such a manner.</span>`);
      this.failInvoke();
    }
    return true;
  }
  /** can_invoke(): you, and every able-bodied, unmuted cultist next to the rune */
  canInvoke(user: Living): Living[] {
    if (this.kind === "manifest" && user.getTurf() !== this.getTurf()) {
      user.toChat(`<span class='cult italic'>You must be standing on ${e(this.name)}!</span>`);
      this.failInvoke();
      return [];
    }
    const out: Living[] = [user];
    const d = def(this.kind);
    if ((d?.cultists ?? 1) > 1 || this.kind === "convert") {
      for (const t of world.turfsInRange(this.getTurf()!, 1)) for (const c of t.contents) {
        if (!(c instanceof Living) || c === user || !isCultist(c) || c.stat !== Stat.Conscious) continue;
        if (c.hasTrait(Trait.Mute)) continue;
        out.push(c);
      }
    }
    return out;
  }
  /** The chanting, the price in blood, and a glow */
  chant(invokers: Living[], invocation?: string) {
    const d = def(this.kind);
    for (const l of invokers) {
      l.say(invocation ?? d?.invocation ?? "Ra'sha yoka!");
      const dmg = this.kind === "malformed" ? 30 : d?.invokeDamage ?? 0;
      if (dmg) {
        l.applyDamage(dmg, "brute");
        l.toChat(`<span class='cult italic'>${e(this.name)} saps your strength!</span>`);
      }
    }
  }
  failInvoke() {
    this.visibleMessage("<span class='warning'>The markings pulse with a small flash of red light, then fall dark.</span>");
  }
  async invoke(invokers: Living[]) {
    const user = invokers[0];
    const t = this.getTurf()!;
    switch (this.kind) {
      case "malformed":
        this.chant(invokers);
        this.qdel();
        return;
      case "convert": return this.offer(invokers);
      case "empower":
        this.chant(invokers);
        world.events.emit("cultEmpower", user);
        return;
      case "teleport": return this.teleport(user);
      case "raise_dead": return this.raiseDead(user, invokers);
      case "wall": {
        if (this.recharging) return;
        this.chant(invokers);
        this.setBarrier(!this.density);
        user.visibleMessage(`<span class='warning'>${e(user.name)} places their hands on ${e(this.name)}, and ${this.density ? "the air above it begins to shimmer" : "the shimmer above it fades"}.</span>`, `<span class='cult italic'>You channel your life energy into ${e(this.name)}, ${this.density ? "temporarily preventing" : "allowing"} passage above it.</span>`);
        user.applyDamage(2, "brute", Math.random() < 0.5 ? "l_arm" : "r_arm");
        return;
      }
      case "summon": {
        const cultists = [...world.players].map((p) => p.mob).filter((m): m is Living => m instanceof Living && isCultist(m) && m.stat !== Stat.Dead && !invokers.includes(m));
        if (!cultists.length) return user.toChat("<span class='cult italic'>You require a summoning target!</span>"), this.failInvoke();
        user.client?.openWindow({ id: `picker:cultsummon${this.id}`, kind: "picker", title: "Followers of the Geometer", width: 280, height: 320, data: { ui: "cultrune", action: "summon", arg: "target", extra: { rune: this.id }, options: cultists.map((c) => ({ id: String(c.id), name: c.name })) } });
        return;
      }
      case "blood_boil": return this.bloodBoil(invokers);
      case "manifest": {
        this.chant(invokers);
        user.client?.openWindow({ id: `picker:cultmanifest${this.id}`, kind: "picker", title: "You tear open a connection to the spirit realm...", width: 300, height: 200, data: { ui: "cultrune", action: "manifest", arg: "choice", extra: { rune: this.id }, options: [{ id: "ghost", name: "Summon a Cult Ghost" }, { id: "ascend", name: "Ascend as a Dark Spirit" }] } });
        return;
      }
      case "apocalypse": return this.apocalypse(invokers);
      case "narsie": return this.narsie(invokers);
    }
    void t;
  }

  // ---- Offer ----
  async offer(invokers: Living[]) {
    if (this.inUse) return;
    const t = this.getTurf()!;
    const targets = t.contents.filter((c): c is Living => c instanceof Living && !isCultist(c));
    if (!targets.length) return this.failInvoke();
    this.inUse = true;
    this.visibleMessage(`<span class='warning'>${e(this.name)} pulses blood red!</span>`);
    const l = targets[Math.floor(Math.random() * targets.length)];
    const convertable = l instanceof Human && l.stat !== Stat.Dead && !l.hasTrait(Trait.Mindshield) && l.job !== "Chaplain" && !cultTeamOf(invokers[0])?.isSacrificeTarget(mindOf(l)) && !!l.client;
    if (l.stat !== Stat.Dead && convertable) {
      this.chant(invokers, "Mah'weyh pleggh at e'ntrath!");
      this.convert(l, invokers);
    } else {
      this.chant(invokers, "Barhah hra zar'garis!");
      await this.sacrifice(l, invokers);
    }
    this.inUse = false;
  }
  convert(l: Human, invokers: Living[]) {
    if (invokers.length < 2) {
      for (const m of invokers) m.toChat(`<span class='warning'>You need at least two invokers to convert ${e(l.name)}!</span>`);
      return;
    }
    if (l.traits.has(Trait.AntiMagic)) {
      for (const m of invokers) m.toChat(`<span class='warning'>Something is shielding ${e(l.name)}'s mind!</span>`);
      return;
    }
    const brute = l.getBruteLoss();
    const burn = l.getFireLoss();
    l.adjustBruteLoss(-brute * 0.75);
    l.adjustFireLoss(-burn * 0.75);
    l.visibleMessage(`<span class='warning'>${e(l.name)} writhes in pain ${brute || burn ? "even as their wounds heal and close" : "as the markings below them glow a bloody red"}!</span>`, "<span class='cultlarge'><i>AAAAAAAAAAAAAA-</i></span>");
    addCultist(l.mind, true);
    cultTeamOf(l)?.checkSize();
    world.spawn("/obj/item/melee/cultblade/dagger", this.getTurf());
    l.toChat("<span class='cult italic'><b>Your blood pulses. Your head throbs. The world goes red. All at once you are aware of a horrible, horrible, truth. The veil of reality has been ripped away and something evil takes root.</b></span>");
    l.toChat("<span class='cult italic'><b>Assist your new compatriots in their dark dealings. Your goal is theirs, and theirs is yours. You serve the Geometer above all else. Bring it back.</b></span>");
    // The cuffs fall away
    const cuffs = l.slots.handcuffed;
    if (cuffs) {
      l.unequip(cuffs, true);
      cuffs.forceMove(l.getTurf());
    }
    l.stuttering = 0;
    log(LogCategory.Game, `${invokers[0].ckey} converted ${l.ckey}/${l.realName} to the cult`);
  }
  async sacrifice(l: Living, invokers: Living[]) {
    const team = cultTeamOf(invokers[0]);
    const target = !!l.mind && !!team?.isSacrificeTarget(l.mind);
    if ((((l instanceof Human || l.isType("/mob/living/silicon/robot")) && l.stat !== Stat.Dead) || target) && invokers.length < 3) {
      for (const m of invokers) m.toChat(`<span class='cult italic'>${e(l.name)} is too greatly linked to the world! You need three acolytes!</span>`);
      return;
    }
    if (target) {
      sacrificed.push(l.mind);
      for (const sacObjective of team!.objectives) {
        if (!(sacObjective instanceof SacrificeObjective) || sacObjective.target !== l.mind) continue;
        sacObjective.sacced = true;
        sacObjective.updateExplanationText();
      }
      for (const p of world.players) if (isCultist(p.mob)) p.toChat("<span class='cultlarge'>\"Yes! This is the one I desire! You have done well.\"</span>");
    } else {
      sacrificed.push(l);
    }
    if (!target) for (const m of invokers) m.toChat(l instanceof Human || l.isType("/mob/living/silicon/robot") ? "<span class='cultlarge'>\"I accept this sacrifice.\"</span>" : "<span class='cultlarge'>\"I accept this meager sacrifice.\"</span>");
    world.spawn("/obj/effect/temp_visual/cult/sac", this.getTurf());
    log(LogCategory.Attack, `${invokers[0].ckey} sacrificed ${l.ckey ?? "npc"}/${l.name} on an Offer rune`);
    // Their soul goes into a stone for the cult to use
    const stone = world.spawn<Soulstone>("/obj/item/soulstone", this.getTurf());
    if (l instanceof Human && l.client) await stone.forceCapture(l, invokers[0]);
    if (l.destroyed) return;
    if (l.isType("/mob/living/silicon/robot")) {
      l.playSound("sound/magic/disable_tech.ogg", 100, true);
      (l as Living & { dust?(): void }).dust?.();
    } else {
      l.playSound("sound/magic/disintegrate.ogg", 100, true);
      l.gib();
    }
  }

  // ---- Teleport ----
  teleport(user: Living) {
    const runes = [...world.instancesOf(Rune)].filter((a) => a.kind === "teleport" && a !== this && world.level(a.z)?.trait !== "away");
    if (!runes.length) {
      user.toChat("<span class='warning'>There are no valid runes to teleport to!</span>");
      return this.failInvoke();
    }
    if (world.level(this.z)?.trait === "away") {
      user.toChat("<span class='cult italic'>You are not in the right dimension!</span>");
      return this.failInvoke();
    }
    user.client?.openWindow({ id: `picker:culttele${this.id}`, kind: "picker", title: "Choose a rune to teleport to.", width: 300, height: 320, data: { ui: "cultrune", action: "teleport", arg: "dest", extra: { rune: this.id }, options: runes.map((r) => ({ id: String(r.id), name: `${r.keyword ? `${r.keyword} ` : ""}${r.getTurf()?.area.name ?? "somewhere"}` })) } });
  }
  /** The rest of the teleport rune's invoke(), once a destination is picked */
  teleportTo(user: Living, dest: Rune) {
    if (!user.adjacent(this) || user.incapacitated() || dest.destroyed) return this.failInvoke();
    const here = this.getTurf()!;
    const there = dest.getTurf();
    if (!there || isBlockedTurf(there, true)) {
      user.toChat("<span class='warning'>The target rune is blocked. Attempting to teleport to it would be massively unwise.</span>");
      return this.failInvoke();
    }
    let movedSomething = false;
    let moveUserLater = false;
    let moveSuccess = false;
    for (const A of [...here.contents] as Movable[]) {
      if (A === (this as Movable) || !A.forceMove || A.isType("/obj/effect/dummy/phased_mob")) continue;
      if (A instanceof Mob) {
        if (!(A instanceof Living)) continue; // Let's not teleport ghosts and AI eyes.
        if (A instanceof Human) {
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase/out", here, { dir: A.dir });
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase", there, { dir: A.dir });
        }
      }
      if (A === user) {
        moveUserLater = true;
        movedSomething = true;
        continue;
      }
      if (!A.anchored) {
        movedSomething = true;
        if (doTeleport(A, there, { forceMove: true, channel: TELEPORT_CHANNEL_CULT })) moveSuccess = true;
      }
    }
    if (!movedSomething) return this.failInvoke();
    this.chant([user]);
    if (moveUserLater && doTeleport(user, there, { channel: TELEPORT_CHANNEL_CULT })) moveSuccess = true;
    if (moveSuccess) {
      this.visibleMessage("<span class='warning'>There is a sharp crack of inrushing air, and everything above the rune disappears!</span>");
      user.toChat(`<span class='cult'>You${moveUserLater ? "r vision blurs, and you suddenly appear somewhere else" : " send everything above the rune away"}.</span>`);
    } else {
      user.toChat(`<span class='cult'>You${moveUserLater ? "r vision blurs briefly, but nothing happens" : "  try send everything above the rune away, but the teleportation fails"}.</span>`);
    }
    // No effect if you stay on lavaland; out of space, the destination shows where it came from
    if (isMiningLevel(here.z) && !isMiningLevel(there.z)) dest.portal("lava");
    else if (here.area.isType("/area/space")) dest.portal("space");
    if (moveSuccess) dest.visibleMessage("<span class='warning'>There is a boom of outrushing air as something appears above the rune!</span>");
  }
  portal(kind: "lava" | "space") {
    this.playSound("sound/effects/sparks1.ogg", 100, true);
    const p = world.spawn<Atom>("/obj/effect/temp_visual/cult/portal", this.getTurf());
    if (kind === "lava") p.iconState = "lava";
    this.desc = `${this.desc ?? ""}<br><b>A tear in reality reveals ${kind === "lava" ? "a coursing river of lava... something recently teleported here from the Lavaland Mines!" : "a black void interspersed with dots of light... something recently teleported here from space."}</b>`;
    this.lightRange = 4;
    this.addTimer(() => {
      this.desc = "An odd collection of symbols drawn in what seems to be blood.";
      this.lightRange = 0;
    }, 600);
  }

  // ---- Revive ----
  raiseDead(user: Living, invokers: Living[]) {
    if (this.inUse) return;
    const t = this.getTurf()!;
    const dead = t.contents.filter((c): c is Living => c instanceof Living && isCultist(c) && (c.stat === Stat.Dead || !c.client));
    if (!dead.length) {
      user.toChat("<span class='cult italic'>There are no dead cultists on the rune!</span>");
      return this.failInvoke();
    }
    const m = dead[0];
    this.chant(invokers, user.name === "Herbert West" ? "To life, to life, I bring them!" : undefined);
    if (m.stat === Stat.Dead) {
      const diff = sacrificed.length - revivesUsed - SOULS_TO_REVIVE;
      if (diff < 0) {
        user.toChat(`<span class='warning'>Your cult must carry out ${-diff} more sacrifice${-diff === 1 ? "" : "s"} before it can revive another cultist!</span>`);
        return this.failInvoke();
      }
      revivesUsed += SOULS_TO_REVIVE;
      m.revive(true);
      // Bring their ghost home
      const ghost = [...world.players].find((p) => p.mob instanceof Observer && (p.mob as Observer).body === m);
      ghost?.setMob(m);
    }
    if (!m.client) {
      this.inUse = true;
      void pollGhosts(`Do you want to play as a ${m.name}, an inactive blood cultist?`, 5).then((ps) => {
        this.inUse = false;
        const p = ps.find((x) => x.mob instanceof Observer);
        if (!p) return this.failInvoke();
        messageAdmins(`${e(p.ckey)} has taken control of ${e(m.name)} to replace an AFK cultist`);
        p.setMob(m);
        this.arise(m);
      });
      return;
    }
    this.arise(m);
  }
  arise(m: Living) {
    m.client?.sendSound({ file: "sound/ambience/antag/bloodcult", volume: 100 });
    m.toChat("<span class='cultlarge'>\"PASNAR SAVRAE YAM'TOTH. Arise.\"</span>");
    m.visibleMessage(`<span class='warning'>${e(m.name)} draws in a huge breath, red light shining from their eyes.</span>`, "<span class='cultlarge'>You awaken suddenly from the void. You're alive!</span>");
  }

  // ---- Barrier ----
  setBarrier(on: boolean) {
    this.density = on;
    this.color = on ? COLORS.red : COLORS.mediumred;
    if (this.densityTimer) clearTimeout(this.densityTimer);
    if (!on) return;
    // Nearby barrier runes go up with it
    for (const a of [...world.instancesOf(Rune)]) {
      if (a === this || a.kind !== "wall" || a.z !== this.z || a.density || a.recharging) continue;
      if (Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) <= 2) a.setBarrier(true);
    }
    this.densityTimer = setTimeout(() => this.loseDensity(), 300_000);
  }
  loseDensity() {
    if (!this.density || this.destroyed) return;
    this.recharging = true;
    this.density = false;
    this.color = "#696969";
    this.addTimer(() => {
      this.recharging = false;
      this.color = COLORS.mediumred;
    }, 50);
  }

  // ---- Boil Blood ----
  async bloodBoil(invokers: Living[]) {
    if (this.inUse) return;
    this.chant(invokers);
    this.inUse = true;
    const t = this.getTurf()!;
    this.visibleMessage(`<span class='warning'>${e(this.name)} turns a bright, glowing orange!</span>`);
    this.color = "#FC9B54";
    this.lightRange = 6;
    const victims = () => world.mobsInView(this, 7).filter((l): l is Living => l instanceof Living && !isCultist(l) && l.stat !== Stat.Dead && l instanceof Human);
    for (const l of victims()) {
      if (l.traits.has(Trait.AntiMagic)) continue;
      l.toChat("<span class='cultlarge'>Your blood boils in your veins!</span>");
    }
    const burn = (mult: number) => {
      for (const l of victims()) if (!l.traits.has(Trait.AntiMagic)) {
        l.adjustBruteLoss(25 * mult);
        l.adjustFireLoss(25 * mult);
      }
    };
    const wait = (ds: number) => new Promise((r) => this.addTimer(() => r(null), ds));
    await wait(4);
    if (this.destroyed) return;
    burn(0.5);
    await wait(5);
    if (this.destroyed) return;
    burn(1);
    await wait(6);
    if (this.destroyed) return;
    burn(1.5);
    world.spawn("/obj/effect/hotspot", t);
    log(LogCategory.Attack, `${invokers[0].ckey} invoked Boil Blood at ${t.x},${t.y},${t.z}`);
    this.qdel();
  }

  // ---- Spirit Realm ----
  async manifestGhost(user: Living) {
    const t = this.getTurf()!;
    if (world.level(t.z)?.trait === "mining" || t.isType("/turf/open/space")) return user.toChat("<span class='cultitalic'><b>The veil is not weak enough here to manifest spirits, you must be on station!</b></span>");
    if (this.ghosts >= 3) {
      user.toChat("<span class='cultitalic'>You are sustaining too many ghosts to summon more!</span>");
      return this.failInvoke();
    }
    for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>Manifest rune invoked in ${e(t.area.name)}.</span>`);
    const onRune = [...world.players].filter((p) => p.mob instanceof Observer && p.mob.getTurf() === t);
    if (!onRune.length) {
      user.toChat(`<span class='cultitalic'>There are no spirits near ${e(this.name)}!</span>`);
      return this.failInvoke();
    }
    const p = onRune[Math.floor(Math.random() * onRune.length)];
    const h = world.spawn<Human>("/mob/living/carbon/human", t);
    h.realName = h.name = p.mob!.name;
    h.alpha = 150;
    h.seeInvisible = 60; // SEE_INVISIBLE_OBSERVER: a cult ghost sees the other spirits
    equipOutfit(h, "/datum/outfit/ghost_cultist");
    this.ghosts++;
    this.playSound("sound/magic/exit_blood.ogg", 50, true);
    this.visibleMessage(`<span class='warning'>A cloud of red mist forms above ${e(this.name)}, and from within steps... a ${h.gender === "female" ? "wo" : ""}man.</span>`);
    user.toChat(`<span class='cultitalic'>Your blood begins flowing into ${e(this.name)}. You must remain in place and conscious to maintain the forms of those summoned. This will hurt you slowly but surely...</span>`);
    const shield = world.spawn<Atom>("/obj/structure/emergency_shield/invoker", t);
    p.setMob(h);
    makeCultist(h);
    h.traits.add("summoned_ghost" as Trait);
    h.toChat("<span class='cultitalic'><b>You are a servant of the Geometer. You have been made semi-corporeal by the cult of Nar'Sie, and you are to serve them at all costs.</b></span>");
    // The invoker bleeds for as long as the servant stands
    const sustain = () => {
      if (this.destroyed || user.destroyed || h.destroyed || user.getTurf() !== t || user.stat !== Stat.Conscious || h.stat !== Stat.Conscious) {
        shield.qdel();
        this.ghosts--;
        if (!h.destroyed) {
          h.visibleMessage(`<span class='warning'>${e(h.name)} suddenly dissolves into bones and ashes.</span>`, "<span class='cultlarge'>Your link to the world fades. Your form breaks apart.</span>");
          for (const i of [...h.contents]) if (i instanceof Item && !i.isType("/obj/item/organ")) {
            h.unequip(i, true);
            i.forceMove(h.getTurf());
          }
          (h as Human & { dust?(): void }).dust?.() ?? h.gib();
        }
        return;
      }
      user.applyDamage(1, "brute");
      setTimeout(sustain, 1000);
    };
    setTimeout(sustain, 1000);
  }
  ascend(user: Living) {
    const t = this.getTurf()!;
    this.inUse = true;
    user.color = COLORS.darkred;
    user.visibleMessage(`<span class='warning'>${e(user.name)} freezes statue-still, glowing an unearthly red.</span>`, "<span class='cult'>You see what lies beyond. All is revealed. In this form you find that your voice booms louder and you can mark targets for the entire cult</span>");
    const g = ghostize(user, true) as Observer | null;
    if (g) {
      g.name = `Dark Spirit of ${g.name}`;
      g.color = "#FF0000";
      new CultSpiritComm().grant(g);
      new GhostMark().grant(g);
    }
    const hold = () => {
      if (user.destroyed) return void (this.inUse = false);
      if (user.getTurf() !== t) {
        user.visibleMessage(`<span class='warning'>A spectral tendril wraps around ${e(user.name)} and pulls them back to the rune!</span>`);
        user.forceMove(t);
      }
      if (user.client || user.health <= 10) {
        if (user.health <= 10) g?.toChat("<span class='cultitalic'>Your body can no longer sustain the connection!</span>");
        else {
          user.visibleMessage(`<span class='warning'>${e(user.name)} slowly relaxes, the glow around them dimming.</span>`, `<span class='danger'>You are re-united with your physical form. ${e(this.name)} releases its hold over you.</span>`);
          user.paralyze(40);
        }
        user.color = null;
        const ghostPlayer = [...world.players].find((p) => p.mob === g);
        ghostPlayer?.setMob(user);
        this.inUse = false;
        return;
      }
      setTimeout(hold, 500);
    };
    setTimeout(hold, 500);
  }

  // ---- Apocalypse ----
  apocalypse(invokers: Living[]) {
    if (this.inUse) return;
    const user = invokers[0];
    const place = this.getTurf()!.area;
    const summonSpots = summonSpotsOf(user);
    if (summonSpots.length <= 1) return user.toChat("<span class='cultlarge'>Only one ritual site remains - it must be reserved for the final summoning!</span>");
    if (!summonSpots.includes(place)) return user.toChat(`<span class='cultlarge'>The Apocalypse rune will remove a ritual site, where Nar'Sie can be summoned, it can only be scribed in ${e(englishList(summonSpots.map((a) => a.name)))}!</span>`);
    this.chant(invokers);
    summonSpots.splice(summonSpots.indexOf(place), 1);
    this.inUse = true;
    const t = this.getTurf()!;
    // The fewer of you there are, the harder it hits
    const players = [...world.players].filter((p) => p.mob instanceof Living);
    const cultists = players.filter((p) => isCultist(p.mob)).length;
    const intensity = Math.max(60, 360 - 360 * (cultists / Math.max(1, players.length) + 0.3) ** 2);
    this.playSound("sound/magic/enter_blood.ogg", 100, true);
    this.visibleMessage("<span class='warning'>A colossal shockwave of energy bursts from the rune, disintegrating it in the process!</span>");
    for (const l of world.mobsInView(this, 3)) if (l instanceof Living) l.paralyze(30);
    empulse(t, Math.round(0.42 * intensity), 1);
    for (const p of players) if (isCultist(p.mob)) {
      p.toChat(`<span class='cultlarge'>An Apocalypse Rune was invoked in the ${e(place.name)}, it is no longer available as a summoning site!</span>`);
      p.sendSound({ file: "sound/effects/pope_entry", volume: 100 });
    }
    // A desperate cult gets the side effects too
    if (intensity >= 285) {
      const roll = Math.random() * 100;
      if (roll < 10) SSevents.trigger("disease_outbreak");
      else if (roll < 20) SSevents.trigger("mice_migration");
      else if (roll < 30) SSevents.trigger("anomaly");
      else if (roll < 40) SSevents.trigger("meteor_wave");
    }
    log(LogCategory.Game, `${user.ckey} invoked an Apocalypse rune in ${place.name}`);
    this.qdel();
  }

  // ---- Nar'Sie ----
  async narsie(invokers: Living[]) {
    const user = invokers[0];
    const t = this.getTurf()!;
    if (this.inUse || t.z !== world.stationZ) return;
    const summonObjective = cultTeamOf(user)?.summonObjective();
    if (!summonObjective) return;
    if (!summonObjective.summonSpots.includes(t.area)) return user.toChat(`<span class='cultlarge'>The Geometer can only be summoned where the veil is weak - in ${e(englishList(summonObjective.summonSpots.map((a) => a.name)))}!</span>`);
    if (summonObjective.summoned) {
      for (const m of invokers) m.toChat("<span class='warning'>Nar'Sie is already on this plane!</span>");
      return;
    }
    this.inUse = true;
    this.chant(invokers);
    for (const p of world.players) p.sendSound({ file: "sound/effects/dimensional_rend", volume: 100 });
    await new Promise((r) => setTimeout(r, 4000));
    if (!this.destroyed) this.color = COLORS.red;
    summonObjective.summoned = true;
    log(LogCategory.Game, "Nar'Sie was summoned");
    // Nar'Sie comes through even if the rune is gone
    world.events.emit("narsieSummoned", t);
  }
}

/** SOULS_TO_REVIVE: the sacrifices each revive costs */
const SOULS_TO_REVIVE = 3;
/** GLOB.sacrificed: every soul given to the Geometer */
const sacrificed: unknown[] = [];
/** rune/raise_dead's revives_used: the cult gets its first revive free */
let revivesUsed = -SOULS_TO_REVIVE;

/** Where the invoker's cult may summon Nar'Sie */
const summonSpotsOf = (M: Mob): Area[] => cultTeamOf(M)?.summonObjective()?.summonSpots ?? [];

// ---- scribing with the ritual dagger ----
export class RitualDagger extends CultBlade {
  override type = "/obj/item/melee/cultblade/dagger";
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isCultist(user) || user instanceof Observer) out.push("<span class='cult'>The scriptures of the Geometer. Allows the scribing of runes and access to the knowledge archives of the cult of Nar'Sie.<br>Striking a cult structure will unanchor or reanchor it.<br>Striking another cultist with it will purge holy water from them.<br>Striking a noncultist, however, will tear their flesh.</span>");
    return out;
  }
  /** A cultist struck with the dagger has the holy water purged from them (turned unholy) */
  override attack(target: Mob, user: Mob) {
    if (isCultist(target)) {
      const r = (target as Living & { reagents?: { amount(p: string): number; remove(p: string, n: number): number; add(p: string, n: number): number } }).reagents;
      const holy = r?.amount("/datum/reagent/water/holywater") ?? 0;
      if (r && holy > 0) {
        user.toChat(`<span class='cult'>You remove the taint from ${e(target.name)}.</span>`);
        r.remove("/datum/reagent/water/holywater", holy);
        r.add("/datum/reagent/fuel/unholywater", holy);
        log(LogCategory.Attack, `${user.ckey} purged the holy water from ${target.ckey ?? target.name}`);
      }
      return;
    }
    super.attack(target, user);
  }
  override attackSelf(user: Mob) {
    if (!isCultist(user)) return user.toChat("<span class='warning'>You can't make sense of the markings on the blade.</span>");
    user.client?.openWindow({ id: "picker:cultrune", kind: "picker", title: "Scribe Rune", width: 360, height: 420, data: { ui: "cultrune", action: "scribe", arg: "rune", options: RUNE_DEFS.map((d) => ({ id: d.id, name: `${d.name} - ${d.desc}` })) } });
  }
}
async function scribe(u: Human, id: string, keyword = "") {
  const d = def(id);
  const t = u.getTurf();
  if (!d || !t || t.contents.some((c) => c instanceof Rune)) return u.toChat("<span class='cult'>There is already a rune here.</span>");
  if (!(u.held.some((h) => h?.isType("/obj/item/melee/cultblade/dagger")))) return;
  if (id === "narsie" || id === "apocalypse") {
    const sacObjective = cultTeamOf(u)?.sacrificeObjective();
    if (id === "narsie" && sacObjective && !sacObjective.checkCompletion()) return u.toChat("<span class='cultlarge'>The sacrifice is not complete. The veil is still too strong!</span>");
    const summonSpots = summonSpotsOf(u);
    if (!summonSpots.includes(t.area)) return u.toChat(`<span class='cultlarge'>The veil is not weak enough here. The ritual sites are ${e(englishList(summonSpots.map((a) => a.name)))}.</span>`);
    if (id === "narsie") {
      priorityAnnounce(`Figments from an eldritch god are being summoned by someone in ${t.area.name} from an unknown dimension. Disrupt the ritual at all costs!`, "Central Command Higher Dimensional Affairs", "sound/ai/spanomalies");
      for (const n of world.turfsInRange(t, 1)) if (n !== t) world.spawn("/obj/structure/emergency_shield/sanguine", n);
    }
  }
  u.visibleMessage(`<span class='warning'>${e(u.name)} cuts open their arm and begins writing in their own blood!</span>`, "<span class='cult'>You slice open your arm and begin drawing a sigil of the Geometer.</span>");
  u.applyDamage(d.scribeDamage ?? 0.1, "brute", Math.random() < 0.5 ? "l_arm" : "r_arm");
  const ok = await u.doAfter(d.scribeDelay ?? 40, null);
  // The shield comes down either way
  if (id === "narsie") for (const n of world.turfsInRange(t, 1)) for (const c of [...n.contents]) if (c.isType("/obj/structure/emergency_shield/sanguine")) c.qdel();
  if (!ok || t.contents.some((c) => c instanceof Rune)) return;
  const rune = world.spawn<Rune>("/obj/effect/rune", t);
  rune.setup(id, keyword);
  u.toChat(`<span class='cult'>The ${e(d.name.toLowerCase())} rune ${d.name === "Nar'Sie" ? "" : "is "}complete.</span>`);
  log(LogCategory.Game, `${u.ckey} scribed a ${d.name} rune in ${t.area.name}`);
}
registerUI("cultrune", async (p, action, params) => {
  const u = p.mob;
  if (!(u instanceof Living) || !isCultist(u)) return;
  if (action === "scribe" && u instanceof Human) {
    const id = String(params.rune);
    if (def(id)?.keyword) {
      u.client?.openWindow({ id: "cultrunekey", kind: "textinput", title: "Teleport Rune", width: 300, height: 160, data: { ui: "cultrune", action: "keyword", arg: "text", extra: { rune: id }, prompt: "Please name this rune's keyword.", maxLength: 30 } });
      return;
    }
    return scribe(u, id);
  }
  if (action === "keyword" && u instanceof Human) return scribe(u, String(params.rune), String(params.text ?? "").trim().slice(0, 30));
  if (action === "construct_keyword") {
    const word = String(params.text ?? "").trim().slice(0, 30);
    if (word) void constructRune(u, "teleport", word);
    return;
  }
  const rune = world.get(Number(params.rune));
  if (!(rune instanceof Rune) || !u.adjacent(rune)) return;
  if (action === "teleport") {
    const dest = world.get(Number(params.dest));
    if (dest instanceof Rune && dest.kind === "teleport") rune.teleportTo(u, dest);
  } else if (action === "summon") {
    const target = world.get(Number(params.target));
    if (!(target instanceof Living) || !isCultist(target)) return u.toChat(`<span class='cult italic'>They are not a follower of the Geometer!</span>`), rune.failInvoke();
    if (target.stat === Stat.Dead) return u.toChat(`<span class='cult italic'>${e(target.name)} has died!</span>`), rune.failInvoke();
    if (target.pulledBy || target.buckledTo) return u.toChat(`<span class='cult italic'>${e(target.name)} is being held in place!</span>`), rune.failInvoke();
    if (world.level(target.z)?.trait === "away") return u.toChat(`<span class='cult italic'>${e(target.name)} is not in our dimension!</span>`), rune.failInvoke();
    const invokers = rune.canInvoke(u);
    if (invokers.length < 2) return rune.failInvoke();
    target.visibleMessage(`<span class='warning'>${e(target.name)} suddenly disappears in a flash of red light!</span>`, "<span class='cult italic'><b>Overwhelming vertigo consumes you as you are hurled through the air!</b></span>");
    rune.chant(invokers);
    rune.visibleMessage(`<span class='warning'>A foggy shape materializes atop ${e(rune.name)} and solidifes into ${e(target.name)}!</span>`);
    target.forceMove(rune.getTurf());
    rune.qdel();
  } else if (action === "manifest") {
    if (u.traits.has("summoned_ghost" as Trait)) return u.toChat("<span class='cult italic'>Ghosts can't summon more ghosts!</span>");
    if (params.choice === "ghost") await rune.manifestGhost(u);
    else if (params.choice === "ascend") rune.ascend(u);
  }
});

// ---- constructs summoning runes (rune_spawn_action.dm) ----
const CONSTRUCT_RUNES: { path: string; kind: string; name: string; state: string; word: string; color: string }[] = [
  { path: "/mob/living/simple_animal/hostile/construct/armored", kind: "wall", name: "Summon Barrier Rune", state: "barrier", word: "rune4", color: COLORS.darkred },
  { path: "/mob/living/simple_animal/hostile/construct/wraith", kind: "teleport", name: "Summon Teleport Rune", state: "telerune", word: "rune2", color: COLORS.teleport },
  { path: "/mob/living/simple_animal/hostile/construct/builder", kind: "raise_dead", name: "Summon Revive Rune", state: "revive", word: "rune1", color: COLORS.mediumred },
];
const runeCooldowns = new WeakMap<Mob, number>();
/** Summon Rune: after a delay, a rune appears under the construct as though it had been there all along */
export async function constructRune(c: Living, kind: string, keyword = "") {
  const spec = CONSTRUCT_RUNES.find((r) => r.kind === kind);
  const t = c.getTurf();
  if (!spec || !t || !isCultist(c) || (runeCooldowns.get(c) ?? 0) > Date.now()) return null;
  if (t.isType("/turf/open/space")) return c.toChat("<span class='warning'>You cannot scribe runes in space!</span>"), null;
  if (t.contents.some((x) => x instanceof Rune)) return c.toChat("<span class='cult'>There is already a rune here.</span>"), null;
  const lvl = world.level(t.z);
  if (t.z !== world.stationZ && lvl?.trait !== "mining" && lvl?.trait !== "lavaland") return c.toChat("<span class='warning'>The veil is not weak enough here.</span>"), null;
  const fx = [`/obj/effect/temp_visual/cult/rune_spawn`, `/obj/effect/temp_visual/cult/rune_spawn/${spec.word}`, `/obj/effect/temp_visual/cult/rune_spawn/${spec.word}/inner`, `/obj/effect/temp_visual/cult/rune_spawn/${spec.word}/center`].map((p) => world.spawn(p, t, { color: spec.color }));
  runeCooldowns.set(c, Date.now() + 180_000);
  t.playSound("sound/magic/enter_blood.ogg", 100);
  // Engraved floor halves the time
  const ok = await c.doAfter(t.isType("/turf/open/floor/engine/cult") ? 30 : 60, c);
  if (!ok || c.getTurf() !== t || t.contents.some((x) => x instanceof Rune)) {
    for (const f of fx) if (!f.destroyed) f.qdel();
    runeCooldowns.delete(c);
    return null;
  }
  const rune = world.spawn<Rune>("/obj/effect/rune", t);
  rune.setup(kind, keyword);
  if (kind === "wall") rune.setBarrier(true);
  return rune;
}
world.events.on("constructCreated", (c: Living) => {
  const spec = CONSTRUCT_RUNES.find((r) => c.type === r.path || c.type.startsWith(`${r.path}/`));
  if (!spec || c.type.endsWith("/hostile")) return;
  c.addAction({ id: "construct_summon_rune", name: spec.name, icon: "icons/mob/actions/actions_cult", state: spec.state, bg: "bg_demon", theme: "cult", use: () => {
    if (!isCultist(c)) return;
    if (spec.kind === "teleport") {
      c.client?.openWindow({ id: "construnekey", kind: "textinput", title: "Words of Power", width: 300, height: 160, data: { ui: "cultrune", action: "construct_keyword", arg: "text", prompt: "Enter a keyword for the new rune.", maxLength: 30 } });
      return;
    }
    void constructRune(c, spec.kind);
  } });
});

registerType("/obj/effect/rune", Rune);
registerType("/obj/item/melee/cultblade/dagger", RitualDagger);
