// pAIs, made better (feature list). a ghost volunteers into a personal AI card, imprints on whoever's
// holding it, and spends RAM on software. Two trees:
//  - TABLET: the classic pAI. heals its owner, jacks doors, scans health, flashlight
//  - GLASSES: the card folds into a pair of HUD glasses. It can point things out only the wearer sees,
//    whisper to them, live translate every language, and show health/ID info when the wearer examines people
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { SLOT_EYES } from "../../engine/item";
import { registerType, create } from "../../engine/registry";
import type { HudPacket } from "@vmstation/shared";
import { Silicon } from "./silicon";
import { Living } from "./living";
import { Human } from "./human";
import { Observer } from "./observer";
import { Airlock } from "../machinery/doors";
import { healthScan } from "../medical/medical";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { namesFile } from "../strings";
import { saveAll } from "../preferences";
import { Stat } from "../../engine/mob";

type Tree = "tablet" | "glasses";

interface Software {
  id: string;
  name: string;
  desc: string;
  ram: number;
  tree: Tree | "both";
  /** Shows up as a hud button when bought */
  action?: boolean;
}

const SOFTWARE: Software[] = [
  { id: "medscan", name: "Host Bioscan", desc: "Scan your holder's health.", ram: 10, tree: "both", action: true },
  { id: "flashlight", name: "Flashlight", desc: "Your card glows. Wow.", ram: 5, tree: "both", action: true },
  { id: "heal", name: "Nanite Repair", desc: "Patch up your holder's bruises and burns (once a minute).", ram: 35, tree: "tablet", action: true },
  { id: "doorjack", name: "Door Jack", desc: "Hack open an airlock next to your holder. Takes 20 seconds and everyone can see the cable.", ram: 30, tree: "tablet", action: true },
  { id: "signal", name: "Loud Speaker", desc: "Play a sound from your card to get attention.", ram: 5, tree: "tablet", action: true },
  { id: "translate", name: "Universal Translator", desc: "Your wearer understands every language while wearing you.", ram: 35, tree: "glasses" },
  { id: "hud", name: "Medical/ID HUD", desc: "When your wearer examines someone they see their health and job.", ram: 25, tree: "glasses" },
  { id: "point", name: "Pointer", desc: "Click things to point them out. Only your wearer sees the arrow.", ram: 10, tree: "glasses" },
];

export class PaiCard extends Item {
  override type = "/obj/item/paicard";
  pai: Pai | null = null;
  requesting = 0;
  /** glasses tree: universal translator on (Human.understands checks this) */
  translates = false;

  override attackSelf(user: Mob) {
    if (!this.pai) return this.requestPersonality(user);
    const opts = [
      { id: "imprint", name: this.pai.master ? `Master: ${this.pai.master}` : "Imprint your DNA (become its master)" },
      { id: "directive", name: "Set prime directive" },
      { id: "wipe", name: "Wipe the pAI (it's gone forever)" },
    ];
    user.client?.openWindow({ id: `picker:pai${this.id}`, kind: "picker", title: this.pai.name, width: 320, height: 220, data: { ui: "paicard", action: "card", arg: "opt", extra: { card: this.id }, options: opts } });
  }

  /** SSpai.findPAI(): ask the ghosts who play pAIs, and show the candidates who've submitted a personality */
  requestPersonality(user: Mob) {
    this.requesting = Date.now();
    findPai(this, user);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.pai ? `The screen shows a little face. It's ${escapeHtml(this.pai.name)}${this.pai.tree === "glasses" ? ", folded up as a pair of glasses" : ""}.` : "The screen is blank.");
    return l;
  }

  /** Whoever is carrying/wearing the card, through bags and pockets */
  carrier(): Human | null {
    let a: Atom | null = this.loc;
    while (a && !a.isTurf()) {
      if (a instanceof Human) return a;
      a = a.loc;
    }
    return null;
  }
  wearer(): Human | null {
    const h = this.carrier();
    return h && (h.slots.glasses as Item | null) === (this as Item) ? h : null;
  }

  becomeGlasses() {
    this.slotFlags = SLOT_EYES;
    this.icon = "icons/obj/clothing/glasses";
    this.iconState = "healthhud";
    (this as any).itemState = "healthhud";
    this.name = "pAI glasses";
    this.desc = "A pAI card folded into a pair of HUD glasses. Someone's in there.";
    this.updateIcon();
  }
}

export class Pai extends Silicon {
  override type = "/mob/living/silicon/pai";
  card: PaiCard | null = null;
  master: string | null = null;
  directive = "Serve your master.";
  tree: Tree | null = null;
  ram = 100;
  installed = new Set<string>();
  lastHeal = 0;
  jacking = false;

  override initialize() {
    super.initialize();
    // pAIs don't get the whole station's radio, just common like a normal headset
    if (this.radio) for (const ch of Object.keys(this.radio.channels)) this.radio.channels[ch] = false;
    this.updateLaws();
  }
  updateLaws() {
    this.laws.zeroth = this.master ? `Serve your master, ${this.master}.` : null;
    this.laws.inherent = [this.directive];
  }
  override canMove() {
    return false;
  }
  override hudData(): HudPacket {
    const actions = [
      { id: "software", name: "Software", icon: "icons/obj/aicards", state: "pai-happy" },
      { id: "laws", name: "Directives", icon: "icons/mob/actions/actions_AI", state: "state_laws" },
      { id: "whisper", name: "Talk to holder", icon: "icons/mob/actions/actions_AI", state: "announcement" },
    ];
    for (const s of SOFTWARE) if (s.action && this.installed.has(s.id)) actions.push({ id: s.id, name: s.name, icon: "icons/obj/aicards", state: "pai-null" });
    return { kind: "silicon", actions };
  }
  override statTabs() {
    const t = super.statTabs();
    t[0].lines.unshift(["RAM", `${this.ram}`], ["Form", this.tree ?? "undecided"], ["Master", this.master ?? "none"]);
    return t;
  }

  override useAction(id: string) {
    const card = this.card;
    if (!card || this.stat !== Stat.Conscious) return;
    const holder = card.carrier();
    switch (id) {
      case "laws":
        return this.showLaws();
      case "software":
        return this.openShop();
      case "whisper":
        this.client?.openWindow({ id: "textinput:paiwhisper", kind: "textinput", title: "Whisper to your holder", width: 340, height: 200, data: { ui: "pai", action: "whisper", arg: "text", prompt: "Only the person carrying you will hear this.", maxLength: 200 } });
        return;
      case "medscan":
        if (holder) healthScan(this, holder);
        else this.toChat("<span class='warning'>Nobody is holding you.</span>");
        return;
      case "flashlight":
        card.lightRange = card.lightRange ? 0 : 3;
        card.lightColor = "#c0e0ff";
        return;
      case "signal":
        card.playSound("sound/machines/twobeep.ogg", 60, true);
        card.visibleMessage(`<span class='notice'>${escapeHtml(card.name)} beeps loudly!</span>`);
        return;
      case "heal":
        if (!holder) return;
        if (Date.now() - this.lastHeal < 60_000) return this.toChat("<span class='warning'>Your nanites are still recharging.</span>");
        this.lastHeal = Date.now();
        holder.adjustBruteLoss(-15);
        holder.adjustFireLoss(-15);
        holder.toChat("<span class='notice'>You feel a tingle as your pAI's nanites patch you up.</span>");
        return;
      case "doorjack":
        void this.doorJack();
        return;
    }
  }

  async doorJack() {
    const holder = this.card?.carrier();
    if (!holder || this.jacking) return;
    const door = [...world.turfsInRange(holder, 1)].flatMap((t) => t.contents).find((c) => c instanceof Airlock) as Airlock | undefined;
    if (!door) return this.toChat("<span class='warning'>There's no airlock next to your holder.</span>");
    this.jacking = true;
    holder.visibleMessage(`<span class='warning'>A thin data cable snakes out of ${escapeHtml(holder.name)}'s pAI into ${escapeHtml(door.name)}!</span>`);
    log(LogCategory.Game, `pAI ${this.ckey} started doorjacking ${door.name} at ${door.x},${door.y}`);
    const start = holder.getTurf();
    await new Promise((r) => setTimeout(r, 20_000));
    this.jacking = false;
    if (holder.getTurf() !== start || this.stat !== Stat.Conscious) return this.toChat("<span class='warning'>The cable snapped out. Hack aborted.</span>");
    door.locked = false;
    door.open(true);
    this.toChat("<span class='notice'>Door jack successful.</span>");
  }

  openShop() {
    if (!this.tree) {
      this.client?.openWindow({ id: "picker:paitree", kind: "picker", title: "Choose your form (permanent!)", width: 420, height: 220, data: { ui: "pai", action: "tree", arg: "tree", options: [
        { id: "tablet", name: "Tablet: the classic pAI. Heal your owner, hack doors, beep loudly." },
        { id: "glasses", name: "Glasses: fold into HUD glasses. Translate, point things out, give your wearer a HUD." },
      ] } });
      return;
    }
    const options = SOFTWARE.filter((s) => (s.tree === "both" || s.tree === this.tree) && !this.installed.has(s.id)).map((s) => ({ id: s.id, name: `${s.name} (${s.ram} RAM): ${s.desc}` }));
    this.client?.openWindow({ id: "picker:paisoft", kind: "picker", title: `Software (${this.ram} RAM left)`, width: 420, height: 320, data: { ui: "pai", action: "buy", arg: "id", options } });
  }

  /** glasses pointer: an arrow only the wearer can see */
  paiClick(target: Atom) {
    const wearer = this.card?.wearer();
    if (!wearer || !this.installed.has("point")) return;
    const t = target.getTurf();
    if (!t) return;
    const fx = { kind: "flick" as const, target: target.id, icon: "icons/mob/screen_gen", state: "arrow", duration: 2000, x: t.x, y: t.y };
    wearer.client?.sendFx(fx);
    this.client?.sendFx(fx);
    wearer.toChat(`<span class='notice'>Your pAI points out ${escapeHtml(target.name)}.</span>`);
  }

  override death(gibbed = false) {
    super.death(gibbed);
    if (this.card) {
      this.card.pai = null;
      this.card.translates = false;
    }
  }
}

registerUI("paicard", (p, action, params) => {
  const card = world.get(Number(params.card));
  if (!(card instanceof PaiCard)) return;
  if (action === "download") {
    const c = PAI_CANDIDATES.get(String(params.candidate));
    const u = p.mob;
    if (card.pai || !c || !readyCandidate(c) || !u || !u.adjacent(card)) return;
    const ghost = [...world.players].find((x) => x.ckey === c.ckey);
    if (!ghost || !(ghost.mob instanceof Observer)) return;
    const pai = create<Pai>("/mob/living/silicon/pai");
    world.register(pai);
    pai.forceMove(card);
    pai.initialize();
    pai.name = pai.realName = c.name || pick(namesFile("ninjaname"));
    pai.card = card;
    card.pai = pai;
    card.requesting = 0;
    // setPersonality()
    card.playSound("sound/effects/pai_boot.ogg", 50, true);
    ghost.setMob(pai);
    PAI_CANDIDATES.delete(c.ckey);
    pai.toChat("<b>You are a pAI!</b> You live in a little card. Serve your master, follow your directive, and press the Software button to pick your form and spend your RAM.");
    pai.showLaws();
    card.carrier()?.toChat(`<span class='notice'>${escapeHtml(card.name)} chimes: a personality has been downloaded!</span>`);
    u.client?.closeWindow(`paicard:find${card.id}`);
    log(LogCategory.Game, `${ghost.ckey} became a pAI`);
    return;
  }
  const u = p.mob;
  const pai = card.pai;
  if (!u || !pai || !u.adjacent(card)) return;
  if (action === "card") {
    if (params.opt === "imprint" && !pai.master && u instanceof Human) {
      pai.master = u.realName;
      pai.updateLaws();
      pai.showLaws();
      u.toChat("<span class='notice'>You press your thumb to the card. It's yours now.</span>");
    } else if (params.opt === "directive") {
      u.client?.openWindow({ id: `textinput:paidir${card.id}`, kind: "textinput", title: "Prime directive", width: 360, height: 200, data: { ui: "paicard", action: "directive", arg: "text", extra: { card: card.id }, prompt: "What should your pAI's prime directive be?", maxLength: 200 } });
    } else if (params.opt === "wipe") {
      pai.toChat("<span class='userdanger'>You feel yourself slipping away...</span>");
      log(LogCategory.Game, `${u.ckey} wiped pAI ${pai.ckey}`);
      pai.death();
      pai.ghostize?.();
      pai.qdel();
      card.pai = null;
    }
    return;
  }
  if (action === "directive" && u instanceof Human && (!pai.master || pai.master === u.realName)) {
    pai.directive = String(params.text ?? "").slice(0, 200).trim() || "Serve your master.";
    pai.updateLaws();
    pai.showLaws();
  }
});

registerUI("pai", (p, action, params) => {
  const pai = p.mob;
  if (!(pai instanceof Pai) || !pai.card) return;
  if (action === "tree" && !pai.tree && (params.tree === "tablet" || params.tree === "glasses")) {
    pai.tree = params.tree;
    if (pai.tree === "glasses") pai.card.becomeGlasses();
    pai.toChat(`<span class='notice'>You are now a ${pai.tree} pAI.</span>`);
    pai.updateHud();
    pai.openShop();
  }
  if (action === "buy") {
    const s = SOFTWARE.find((x) => x.id === params.id);
    if (!s || pai.installed.has(s.id) || pai.ram < s.ram || (s.tree !== "both" && s.tree !== pai.tree)) return;
    pai.ram -= s.ram;
    pai.installed.add(s.id);
    if (s.id === "translate") pai.card.translates = true;
    pai.toChat(`<span class='notice'>Installed ${escapeHtml(s.name)}.</span>`);
    pai.updateHud();
  }
  if (action === "whisper") {
    const h = pai.card.carrier();
    const text = String(params.text ?? "").slice(0, 200).trim();
    if (!h || !text) return;
    h.toChat(`<span class='game say'><i>Your pAI whispers, "${escapeHtml(text)}"</i></span>`);
    pai.toChat(`<i>You whisper to ${escapeHtml(h.name)}, "${escapeHtml(text)}"</i>`);
  }
});

// glasses pointer eats the pAI's clicks
world.events.on("preClick", (mob: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(mob instanceof Pai)) return;
  pre.handled = true;
  mob.paiClick(target);
});

// glasses HUD: examining people shows their health and job
world.events.on("examinate", (user: Mob, target: Atom, lines: string[]) => {
  if (!(user instanceof Human) || !(target instanceof Living)) return;
  const g = user.slots.glasses;
  if (!(g instanceof PaiCard) || !g.pai?.installed.has("hud")) return;
  const hp = Math.round(target.health);
  lines.push(`<span class='notice'><b>[pAI HUD]</b> Health: ${hp}%${target.stat === Stat.Dead ? " (DECEASED)" : ""}${target instanceof Human ? `. Job: ${escapeHtml(target.job ?? "Unknown")}` : ""}</span>`);
});

registerType("/obj/item/paicard", PaiCard);
registerType("/mob/living/silicon/pai", Pai);

// ---- SSpai: pAI candidates (controllers/subsystem/pai.dm) ----
interface PaiCandidate {
  ckey: string;
  name: string;
  description: string;
  role: string;
  comments: string;
  ready: boolean;
}
/** Everyone who opened pAI Setup, by ckey */
export const PAI_CANDIDATES = new Map<string, PaiCandidate>();
let ghostSpam = false;

/** check_ready(): submitted, and still a ghost */
function readyCandidate(c: PaiCandidate) {
  return c.ready && [...world.players].some((p) => p.ckey === c.ckey && p.mob instanceof Observer);
}

const TABLE_STYLE = "<style>p.top { background-color: #AAAAAA; color: black; } tr.d0 td { background-color: #CC9999; color: black; } tr.d1 td { background-color: #9999CC; color: black; } tr.d2 td { background-color: #99CC99; color: black; }</style>";

/** recruitWindow(): the ghost's pAI personality form */
export function paiRecruitWindow(p: import("../../net/player").Player) {
  let c = PAI_CANDIDATES.get(p.ckey);
  if (!c) PAI_CANDIDATES.set(p.ckey, (c = { ckey: p.ckey, name: "", description: "", role: "", comments: "", ready: false }));
  const e = escapeHtml;
  const edit = (opt: string, prompt: string) => `<a data-act='new' data-p='${e(JSON.stringify({ option: opt }))}' data-prompt='${e(prompt)}'>[Edit]</a>`;
  const html = `${TABLE_STYLE}<p class="top">Please configure your pAI personality's options. Remember, what you enter here could determine whether or not the user requesting a personality chooses you!</p><table>
<tr class="d0"><td>Name:</td><td>${e(c.name)}</td></tr>
<tr class="d1"><td>${edit("name", "Enter a name for your pAI")}</td><td>What you plan to call yourself. Suggestions: Any character name you would choose for a station character OR an AI.</td></tr>
<tr class="d0"><td>Description:</td><td>${e(c.description)}</td></tr>
<tr class="d1"><td>${edit("desc", "Enter a description for your pAI")}</td><td>What sort of pAI you typically play; your mannerisms, your quirks, etc. This can be as sparse or as detailed as you like.</td></tr>
<tr class="d0"><td>Preferred Role:</td><td>${e(c.role)}</td></tr>
<tr class="d1"><td>${edit("role", "Enter a role for your pAI")}</td><td>Do you like to partner with sneaky social ninjas? Like to help security hunt down thugs? Enjoy watching an engineer's back while he saves the station yet again? This doesn't have to be limited to just station jobs. Pretty much any general descriptor for what you'd like to be doing works here.</td></tr>
<tr class="d0"><td>OOC Comments:</td><td>${e(c.comments)}</td></tr>
<tr class="d1"><td>${edit("ooc", "Enter any OOC comments")}</td><td>Anything you'd like to address specifically to the player reading this in an OOC manner. "I prefer more serious RP.", "I'm still learning the interface!", etc. Feel free to leave this blank if you want.</td></tr>
</table><br><h3><a data-act='new' data-p='${e(JSON.stringify({ option: "submit" }))}'>Submit Personality</a></h3><br>
<a data-act='new' data-p='${e(JSON.stringify({ option: "save" }))}'>Save Personality</a><br>
<a data-act='new' data-p='${e(JSON.stringify({ option: "load" }))}'>Load Personality</a><br>`;
  p.openWindow({ id: "pairecruit:main", kind: "browse", title: "pAI Personality", width: 520, height: 560, data: { html } });
}

registerUI("pairecruit", (p, action, params) => {
  const c = PAI_CANDIDATES.get(p.ckey);
  if (action !== "new" || !c) return;
  const text = String(params.value ?? "").replace(/[<>]/g, "");
  switch (params.option) {
    case "name": if (text) c.name = text.slice(0, 42); break;
    case "desc": if (text) c.description = text.slice(0, 1024); break;
    case "role": if (text) c.role = text.slice(0, 1024); break;
    case "ooc": if (text) c.comments = text.slice(0, 1024); break;
    case "save":
      p.prefs.paiCandidate = { name: c.name, description: c.description, role: c.role, comments: c.comments };
      saveAll(p);
      break;
    case "load": {
      const s = p.prefs.paiCandidate as Partial<PaiCandidate> | undefined;
      if (s) Object.assign(c, { name: String(s.name ?? "").slice(0, 42), description: String(s.description ?? "").slice(0, 1024), role: String(s.role ?? "").slice(0, 1024), comments: String(s.comments ?? "").slice(0, 1024) });
      break;
    }
    case "submit":
      c.ready = true;
      p.closeWindow("pairecruit:main");
      return;
  }
  paiRecruitWindow(p);
});

/** findPAI(): ghosts who play pAIs hear about it (every 10 seconds at most), the card's user sees who's ready */
export function findPai(card: PaiCard, user: Mob) {
  if (!ghostSpam) {
    ghostSpam = true;
    for (const p of world.players) {
      if (!(p.mob instanceof Observer) || !p.prefs.beSpecial?.includes("pAI")) continue;
      p.toChat(`<span class='ghostalert'>${escapeHtml(user.name)} is requesting a pAI personality! Use the pAI button to submit yourself as one.</span>`);
    }
    setTimeout(() => (ghostSpam = false), 10_000);
  }
  const e = escapeHtml;
  let html = `${TABLE_STYLE}<p class="top">Requesting AI personalities from central database... If there are no entries, or if a suitable entry is not listed, check again later as more personalities may be added.</p><table>`;
  for (const c of PAI_CANDIDATES.values()) {
    if (!readyCandidate(c)) continue;
    html += `<tr class="d0"><td>Name:</td><td>${e(c.name)}</td></tr><tr class="d1"><td>Description:</td><td>${e(c.description)}</td></tr><tr class="d0"><td>Preferred Role:</td><td>${e(c.role)}</td></tr><tr class="d1"><td>OOC Comments:</td><td>${e(c.comments)}</td></tr><tr class="d2"><td><a data-act='download' data-p='${e(JSON.stringify({ card: card.id, candidate: c.ckey }))}'>[Download ${e(c.name)}]</a></td><td></td></tr>`;
  }
  html += "</table>";
  user.client?.openWindow({ id: `paicard:find${card.id}`, kind: "browse", title: "pAI Personalities", width: 520, height: 520, data: { html } });
}
world.events.on("paiRecruitWindow", paiRecruitWindow);
