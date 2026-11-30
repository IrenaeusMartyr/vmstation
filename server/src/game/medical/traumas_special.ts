// The brain traumas that bring another player into it. Ported from datums/brain_damage/{imaginary_friend,
// split_personality}.dm: an imaginary friend is a ghost only you (and it) can see and hear, who follows you
// around and can't touch anything; a split personality is a second mind in your head that takes the wheel
// now and then, while you watch helplessly from the back seat
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Mob, Stat, type MobAction } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { dirOffset } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { JOBS, equipOutfit } from "../jobs";
import { pollGhosts } from "../ghost_poll";
import { registerTraumaBehaviour, cureTrauma, type Trauma } from "./traumas";
import { pick, prob } from "../util";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";

const e = escapeHtml;
const playerOf = (m: Mob | null | undefined) => (m ? [...world.players].find((p) => p.mob === m) ?? null : null);

// ---- the imaginary friend ----
export class ImaginaryFriend extends Mob {
  override type = "/mob/camera/imaginary_friend";
  override density = false;
  owner: Human | null = null;
  trauma: Trauma | null = null;
  hidden = false;
  copied: Overlay[] = [];
  /** Only the host and the friend see it (and ghosts, who see everything) */
  visibleTo(m: Mob) {
    if (m === this || m instanceof Observer) return true;
    return m === this.owner && !this.hidden;
  }
  override buildOverlays() {
    return this.copied;
  }
  /** A random crewmember's look (get_flat_human_icon with a random job's outfit) */
  setupFriend() {
    const model = world.spawn<Human>("/mob/living/carbon/human", null);
    const jobs = [...JOBS.values()].filter((j) => j.outfit);
    const job = jobs.length ? pick(jobs) : null;
    if (job?.outfit) equipOutfit(model, job.outfit, { jobTitle: job.title });
    model.updateIcon();
    const look = model.appearance() as unknown as { icon: string; state: string; overlays?: Overlay[] };
    this.icon = look.icon;
    this.iconState = look.state;
    this.copied = look.overlays ?? [];
    this.name = this.realName = model.realName;
    model.qdel();
    this.alpha = this.hidden ? 150 : 255;
  }
  greet() {
    this.toChat(`<span class='notice'><b>You are the imaginary friend of ${e(this.owner?.name ?? "someone")}!</b></span>`);
    this.toChat("<span class='notice'>You are absolutely loyal to your friend, no matter what.</span>");
    this.toChat("<span class='notice'>You cannot directly influence the world around you, but you can see what they cannot.</span>");
  }
  /** Only the host hears us (and ghosts) */
  override say(message: string) {
    const text = message.replace(/[<>]/g, "").trim().slice(0, 256);
    if (!text || !this.owner) return;
    const line = `<span class='game say'><span class='name'>${e(this.name)}</span> <span class='message'>says, "${e(text)}"</span></span>`;
    this.toChat(line);
    this.owner.toChat(line);
    for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`${line} <span class='deadsay'>(to ${e(this.owner.name)})</span>`);
    log(LogCategory.Say, `${this.ckey}/${this.name} (imaginary friend of ${this.owner.ckey}): ${text}`);
  }
  /** Free to wander, but never more than nine tiles from its friend */
  override relayMove(dir: number) {
    const t = this.getTurf();
    if (!t || !this.owner) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    this.dir = dir;
    if (!dest) return;
    const o = this.owner.getTurf();
    if (o && (o.z !== dest.z || Math.max(Math.abs(o.x - dest.x), Math.abs(o.y - dest.y)) > 9)) return;
    this.glideMs = 100;
    this.setLoc(dest, true);
  }
  recall() {
    if (this.owner?.getTurf()) this.forceMove(this.owner.getTurf());
  }
}

/** The friend's buttons: jump back to your friend, and hide from them */
function friendActions(f: ImaginaryFriend): MobAction[] {
  return [
    { id: "imaginary_join", name: "Join", icon: "icons/mob/actions/actions_minor_antag.dmi", state: "join", use: () => f.recall() },
    {
      id: "imaginary_hide", name: "Hide", icon: "icons/mob/actions/actions_minor_antag.dmi", state: "hide", use: () => {
        f.hidden = !f.hidden;
        f.alpha = f.hidden ? 150 : 255;
        f.toChat(f.hidden ? "<span class='notice'>You hide yourself from your friend's view.</span>" : "<span class='notice'>You show yourself to your friend.</span>");
      },
    },
  ];
}

async function makeFriend(t: Trauma) {
  const owner = t.owner;
  const friend = world.spawn<ImaginaryFriend>("/mob/camera/imaginary_friend", owner.getTurf());
  friend.owner = owner;
  friend.trauma = t;
  friend.setupFriend();
  friend.actions.push(...friendActions(friend));
  t.data.friend = friend;
  t.data.initialized = false;
  const candidates = await pollGhosts(`Do you want to play as ${owner.name}'s imaginary friend?`, 30);
  if (!candidates.length || friend.destroyed) {
    friend.qdel();
    return void cureTrauma(t);
  }
  pick(candidates).setMob(friend);
  t.data.initialized = true;
  friend.greet();
}

registerTraumaBehaviour("/datum/brain_trauma/special/imaginary_friend", {
  gain(t) {
    if (t.owner.stat === Stat.Dead || !t.owner.client) return void cureTrauma(t);
    void makeFriend(t);
  },
  life(t) {
    const f = t.data.friend as ImaginaryFriend | undefined;
    if (!f || f.destroyed) return void cureTrauma(t);
    if (t.owner.stat === Stat.Dead) return void cureTrauma(t);
    const ft = f.getTurf(), ot = t.owner.getTurf();
    if (ft && ot && (ft.z !== ot.z || Math.max(Math.abs(ft.x - ot.x), Math.abs(ft.y - ot.y)) > 9)) f.recall();
    // The friend went AFK: a minute later, find a new one. Plenty of fish in the sea of imagination
    if (t.data.initialized && !f.client && !t.data.rerolling) {
      t.data.rerolling = true;
      setTimeout(() => {
        t.data.rerolling = false;
        if (f.destroyed || f.client) return;
        f.qdel();
        void makeFriend(t);
      }, 60_000);
    }
  },
  lose(t) {
    const f = t.data.friend as ImaginaryFriend | undefined;
    if (f && !f.destroyed) {
      if (f.client) f.ghostize?.(false);
      f.qdel();
    }
  },
});

// ---- split personality ----
/** The back seat: a mind inside the body that sees through its eyes but can't do anything */
export class SplitPersonality extends Mob {
  override type = "/mob/living/split_personality";
  override density = false;
  body: Human | null = null;
  override relayMove() {}
  override say(message: string) {
    this.toChat("<span class='warning'>You cannot speak, your other self is controlling your body!</span>");
    void message;
  }
}

function switchPersonalities(t: Trauma) {
  const owner = t.owner;
  const stranger = t.data.strangerSeat as SplitPersonality | undefined;
  const ownerSeat = t.data.ownerSeat as SplitPersonality | undefined;
  if (owner.destroyed || owner.stat === Stat.Dead || !stranger || !ownerSeat || stranger.destroyed || ownerSeat.destroyed) return;
  const inBody: Player | null = playerOf(owner);
  const current = t.data.controller === "owner" ? stranger : ownerSeat; // the mind about to take over
  const free = t.data.controller === "owner" ? ownerSeat : stranger; // where the body's current mind goes
  const waiting = playerOf(current);
  owner.toChat("<span class='userdanger'>You feel your control being taken away... your other personality is in charge now!</span>");
  current.toChat("<span class='userdanger'>You manage to take control of your body!</span>");
  free.name = owner.name;
  if (inBody) inBody.setMob(free);
  if (waiting) waiting.setMob(owner);
  free.eye = owner;
  log(LogCategory.Game, `${waiting?.ckey ?? "?"} assumed control of ${owner.realName} due to split personality (original owner: ${t.data.ownerCkey})`);
  t.data.controller = t.data.controller === "owner" ? "stranger" : "owner";
}

registerTraumaBehaviour("/datum/brain_trauma/severe/split_personality", {
  gain(t) {
    const owner = t.owner;
    if (owner.stat === Stat.Dead) return void cureTrauma(t);
    const seat = () => {
      const s = world.spawn<SplitPersonality>("/mob/living/split_personality", owner);
      s.body = owner;
      s.realName = "unknown conscience";
      s.eye = owner;
      return s;
    };
    t.data.strangerSeat = seat();
    t.data.ownerSeat = seat();
    t.data.controller = "owner";
    t.data.ownerCkey = owner.ckey;
    void (async () => {
      const candidates = await pollGhosts(`Do you want to play as ${owner.name}'s split personality?`, 30);
      const stranger = t.data.strangerSeat as SplitPersonality;
      if (!candidates.length || stranger.destroyed) return void cureTrauma(t);
      const c = pick(candidates);
      c.setMob(stranger);
      stranger.toChat(`<span class='notice'>As a split personality, you cannot do anything but observe. However, you will eventually gain control of your body, switching places with the current personality.</span>`);
      stranger.toChat(`<span class='userdanger'>Do not commit suicide or put the body in a deadly position. Behave like you care about it as much as the owner.</span>`);
      log(LogCategory.Game, `${c.ckey} became ${owner.ckey}'s split personality`);
    })();
  },
  life(t) {
    if (t.owner.stat === Stat.Dead) {
      if (t.data.controller !== "owner") switchPersonalities(t);
      return void cureTrauma(t);
    }
    if (prob(3)) switchPersonalities(t);
  },
  lose(t) {
    // Curing it never leaves the stranger in charge
    if (t.data.controller !== "owner") switchPersonalities(t);
    for (const k of ["strangerSeat", "ownerSeat"]) {
      const s = t.data[k] as SplitPersonality | undefined;
      if (!s || s.destroyed) continue;
      if (s.client) s.ghostize?.(false);
      s.qdel();
    }
  },
});

registerType("/mob/camera/imaginary_friend", ImaginaryFriend);
registerType("/mob/living/split_personality", SplitPersonality);
