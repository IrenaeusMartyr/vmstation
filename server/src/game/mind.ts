// Minds, ported from datums/mind.dm.
//
// A mind is the "person" behind a mob: their key, the job they were given, their memory and every
// antagonist role they hold. It moves with the player when they change bodies (cloning, borging,
// monkeyizing, mind swaps) instead of staying behind with the meat. Antagonist datums belong to the
// mind, never to the body.
import type { Mob } from "../engine/mob";
import type { LanguageHolder } from "../engine/language_holder";
import type { Trait } from "../engine/traits";
import type { Player } from "../net/player";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { adminLookupFlw } from "./admin_links";
import { browse } from "./browse";
import { messageAdminsHtml } from "./announce";
import type { AntagDatum, AntagTeam } from "./antag/antag";
import type { Objective } from "./antag/objective";
import { type AntagHud, transferAntagHuds } from "./antag/antag_hud";
import type { MartialArt } from "./combat/martial";

/** Anything constructable as an antagonist datum, for has_antag_datum() style type checks */
export type AntagClass<T extends AntagDatum = AntagDatum> = abstract new (...args: never[]) => T;

export class Mind {
  /** The userkey this mind belongs to */
  userkey: string | null;
  /** The character's real name when the mind was made (replaces mob/var/original_name) */
  name: string | null = null;
  /** The body this mind is in. Observers keep pointing at it through `Observer.body` */
  current: Mob | null = null;
  /** The mind's own languages, which shadow the body's: they go where the mind goes */
  languageHolder: LanguageHolder | null = null;
  /** Synced with a client: transfer_to() moves the key along with the mind */
  active = false;
  memory = "";
  /** The job SSjob gave this mind */
  assignedRole: string | null = null;
  /** The antagonist role name game modes use while setting up ("traitor", "Changeling"...) */
  specialRole: string | null = null;
  /** The trade somebody brought aboard a ship with them, by the job on the station it is (frontier/callings.ts) */
  calling: string | null = null;
  /** Jobs the game mode decided this mind can't have (a pre_setup antagonist can't be the Captain) */
  restrictedRoles: string[] = [];
  readonly antagDatums: AntagDatum[] = [];
  /** Chaplains and admin-made holy people can use bibles */
  isHoly = false;
  /** linglink: a changeling's Hivemind Link let this mind into the changeling hivemind */
  linglink = false;
  /** Traits on the mind rather than the body (ADD_TRAIT(mind, ...)) */
  readonly traits = new Set<Trait>();
  /** This mind's master, if it has one (adamantine golems, emagged clones) */
  enslavedTo: Mob | null = null;
  /** Can't be converted by cults or revolutions */
  unconvertable = false;
  lateJoiner = false;
  /** world.time of the body's last death */
  lastDeath = 0;
  /** Set by the shuttle manipulator's "Into The Sunset" */
  forceEscaped = false;
  /** martial_art: the art this mind knows; null is the default art, which knows nothing */
  martialArt: MartialArt | null = null;
  /** Recipe types learned from books and the like */
  readonly learnedRecipes = new Set<string>();
  /** antag_hud: the global antag HUD this mind's body is in */
  antagHud: AntagHud | null = null;
  /** team_antag_hud: its team's own HUD */
  teamAntagHud: AntagHud | null = null;
  /** antag_hud_icon_state: the icon its body wears, given to the next one */
  antagHudIconState: string | null = null;
  teamAntagHudIconState: string | null = null;

  constructor(userkey: string | null) {
    this.userkey = userkey;
  }

  /** The player connected to this mind: in its body, in a ghost carrying it, or anywhere under its key */
  private get player(): Player | null {
    if (this.current?.client) return this.current.client;
    for (const m of world.mobs) if (m.mind === this && m.client && m.isType("/mob/dead/observer")) return m.client;
    if (!this.userkey) return null;
    for (const p of world.players) if (p.userkey === this.userkey) return p;
    return null;
  }

  /** get_language_holder(): a copy of the body's own, made the first time it's asked for */
  getLanguageHolder(): LanguageHolder {
    this.languageHolder ??= this.current!.getLanguageHolder(false).copy(this);
    return this.languageHolder;
  }

  /** transfer_to(): move this mind (and its key, if active) into another body */
  transferTo(newCharacter: Mob, forceKeyMove = false): void {
    const oldCurrent = this.current;
    // A mind that never spoke takes the languages of the body it goes into
    this.languageHolder ??= newCharacter.getLanguageHolder(false).copy(this);
    // The key moves with whoever is connected: the old body's client, or a ghost carrying this mind
    const player = this.active || forceKeyMove ? this.player : null;
    if (oldCurrent) oldCurrent.mind = null;
    if (this.userkey) {
      // Transferring into a body that someone else is playing: they get ghosted out of it
      if (newCharacter.userkey && newCharacter.userkey !== this.userkey && newCharacter.client) newCharacter.ghostize(true);
    } else this.userkey = newCharacter.userkey;
    if (newCharacter.mind) newCharacter.mind.current = null;
    // Taken before the datums move their HUDs, which clears them
    const globalHudToTransfer = this.antagHud;
    const teamHudToTransfer = this.teamAntagHud;
    this.current = newCharacter;
    newCharacter.mind = this;
    for (const datum of this.antagDatums) datum.onBodyTransfer(oldCurrent, newCharacter);
    if (newCharacter.isType("/mob/living/carbon")) (newCharacter as Mob & { lastMind: Mind | null }).lastMind = this;
    transferAntagHuds(this, globalHudToTransfer, teamHudToTransfer);
    // transfer_actions(): every button on the old body goes to the new one (the spells follow on mindTransferred,
    // and so does the martial art)
    if (oldCurrent) {
      for (const A of [...oldCurrent.actions]) {
        oldCurrent.removeAction(A.id);
        newCharacter.addAction(A);
      }
    }
    if (oldCurrent) world.events.emit("mindTransferred", oldCurrent, newCharacter, this);
    if (player && player.mob !== newCharacter) player.setMob(newCharacter);
  }

  /** set_death_time() */
  setDeathTime(): void {
    this.lastDeath = world.time;
  }

  /** store_memory(): the original's trim to the last hundred messages' worth starts before the text, so it keeps it all */
  storeMemory(text: string): void {
    this.memory += `${text}<BR>`;
  }

  /** wipe_memory() */
  wipeMemory(): void {
    this.memory = "";
  }

  /** add_antag_datum(): gives this mind an antagonist role, creating or joining its team */
  addAntagDatum<T extends AntagDatum>(datum: T, team: AntagTeam | null = null): T | null {
    if (!datum.canBeOwned(this)) return null;
    const specialized = datum.specialization(this) as T;
    specialized.owner = this;
    this.antagDatums.push(specialized);
    specialized.createTeam(team);
    specialized.getTeam()?.addMember(this);
    specialized.onGain();
    return specialized;
  }

  /** remove_antag_datum() */
  removeAntagDatum(type: AntagClass): void {
    this.hasAntagDatum(type)?.onRemoval();
  }

  /** remove_all_antag_datums() */
  removeAllAntagDatums(): void {
    for (const datum of [...this.antagDatums]) datum.onRemoval();
  }

  /** has_antag_datum(): the first datum of this type (or a subtype, unless checkSubtypes is false) */
  hasAntagDatum<T extends AntagDatum>(type: AntagClass<T>, checkSubtypes = true): T | null {
    for (const datum of this.antagDatums) {
      if (checkSubtypes ? datum instanceof type : datum.constructor === type) return datum as T;
    }
    return null;
  }

  /** Whether this mind holds any antagonist role at all (special_role || antag_datums.len) */
  isAntag(): boolean {
    return this.antagDatums.length > 0 || !!this.specialRole;
  }

  /** get_all_objectives() */
  getAllObjectives(): Objective[] {
    const all: Objective[] = [];
    for (const datum of this.antagDatums) all.push(...datum.objectives);
    return all;
  }

  /** has_objective() */
  hasObjective(type: abstract new (...args: never[]) => Objective): boolean {
    return this.getAllObjectives().some((o) => o instanceof type);
  }

  /** announce_objectives() */
  announceObjectives(): void {
    const lines = ["<span class='notice'>Your current objectives:</span>"];
    this.getAllObjectives().forEach((o, i) => lines.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanationText)}`));
    this.current?.toChat(lines.join("<br>"));
  }

  /** show_memory(): notes and objectives, in a window or, if there are any, in chat */
  showMemory(recipient: Mob, window = true): void {
    const name = this.current?.realName ?? this.name ?? "";
    let output = `<B>${escapeHtml(name)}'s Memories:</B><br>${this.memory}`;
    for (const datum of this.antagDatums) output += datum.antagMemory;
    const objectives = this.getAllObjectives();
    if (objectives.length) {
      output += "<B>Objectives:</B>";
      objectives.forEach((objective, i) => {
        output += `<br><B>Objective #${i + 1}</B>: ${escapeHtml(objective.explanationText)}`;
        const others = objective.getOwners().filter((M) => M !== this);
        if (others.length) output += `<ul>${others.map((M) => `<li>Conspirator: ${escapeHtml(M.name ?? "")}</li>`).join("")}</ul>`;
      });
    }
    if (window) browse(recipient, output, "memory");
    else if (objectives.length || this.memory) recipient.toChat(`<i>${output}</i>`);
  }

  /** enslave_mind_to_creator(): golems and emagged clones serve whoever made them */
  enslaveMindToCreator(creator: Mob): void {
    // The creator's cause takes them in: the cult, the revolution, Ratvar or the operatives
    world.events.emit("mindEnslaved", this, creator);
    this.enslavedTo = creator;
    const current = this.current as (Mob & { faction?: string[] }) | null;
    const master = creator as Mob & { faction?: string[] };
    if (current?.faction && master.faction) {
      const shared = [...new Set([...current.faction, ...master.faction])];
      current.faction = [...shared];
      master.faction = [...shared];
    }
    if (!current || !creator.mind?.specialRole) return;
    messageAdminsHtml(`${adminLookupFlw(current)} has been created by ${adminLookupFlw(creator)}, an antagonist.`);
    current.toChat(`<span class='userdanger'>Despite your creators current allegiances, your true master remains ${escapeHtml(creator.realName)}. If their loyalties change, so do yours. This will never change unless your creator's body is destroyed.</span>`);
  }
}

/** SSticker.minds: every mind made this round */
export const minds: Mind[] = [];

/** mob/proc/mind_initialize(): updates the mob's mind, or creates one if it has none */
export function mindInitialize(mob: Mob): Mind {
  let mind = mob.mind;
  if (mind) mind.userkey = mob.userkey;
  else {
    mind = new Mind(mob.userkey);
    minds.push(mind);
    mob.mind = mind;
  }
  if (!mind.name) mind.name = mob.realName || mob.name;
  mind.current = mob;
  // The carbon, human, AI, cyborg and pAI overrides
  if (mob.isType("/mob/living/carbon")) (mob as Mob & { lastMind: Mind | null }).lastMind = mind;
  if (mob.isType("/mob/living/carbon/human") && !mind.assignedRole) mind.assignedRole = "Unassigned";
  else if (mob.isType("/mob/living/silicon/ai")) mind.assignedRole = "AI";
  else if (mob.isType("/mob/living/silicon/robot")) mind.assignedRole = "Cyborg";
  else if (mob.isType("/mob/living/silicon/pai")) {
    mind.assignedRole = "pAI";
    mind.specialRole = "";
  }
  world.events.emit("mindInitialize", mob, mind);
  return mind;
}

// living/Login(): what they know and what they're after
world.events.on("mobLogin", (mob: Mob) => {
  if (!mob.isType("/mob/dead")) mob.mind?.showMemory(mob, false);
});

// living/Logout(): a body its key has left has an inactive mind, so moving that mind about brings no ghost back
world.events.on("mobLogout", (mob: Mob) => {
  if (!mob.isType("/mob/dead") && !mob.userkey && mob.mind) mob.mind.active = false;
});

/** mob/proc/sync_mind(): called when a client takes control of a living mob */
export function syncMind(mob: Mob): Mind {
  const mind = mindInitialize(mob);
  mind.active = true;
  return mind;
}

/** The mind of a mob, creating one for keyless mobs that need one (admin-made antagonists) */
export function mindOf(mob: Mob): Mind {
  return mob.mind ?? mindInitialize(mob);
}

/** mob.userkey = key: whoever is connected with that key takes over the mob */
export function setUserkey(M: Mob, userkey: string | null) {
  M.userkey = userkey;
  if (!userkey) return;
  for (const p of world.players) if (p.userkey === userkey && p.mob !== M) p.setMob(M);
}

world.events.on("mobDeath", (m: Mob) => m.mind?.setDeathTime());

/** Whether somebody does a job for a living: it is their job, or the trade they brought aboard a ship */
export const hasTrade = (M: { mind?: unknown; job?: unknown } | null | undefined, job: string): boolean => {
  const mind = M?.mind as Mind | null | undefined;
  return M?.job === job || mind?.assignedRole === job || mind?.calling === job;
};
