// The special brain traumas (datums/brain_damage/special.dm), rare and somewhat beneficial and the easiest to cure, so
// keeping one means leaving the others; and the ones that bring another player in (imaginary_friend.dm and
// split_personality.dm). An imaginary friend is a ghost only you (and it) can see and hear, who follows you around and
// can't touch anything; the trapped owner is the same with the body's old owner as the figment, left behind by a bolt of
// possession. A split personality is a second mind in your head that takes the wheel now and then, while you watch
// from the back seat; a brainwashed mind waits for its codeword instead.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Turf } from "../../engine/turf";
import { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { Mob, Stat, type MobAction } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { dirOffset, dirTo } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Carbon, Human, randomName } from "../mobs/human";
import { Observer, followLink } from "../mobs/observer";
import { JOBS, equipOutfit } from "../jobs";
import { pollGhostCandidates } from "../ghost_poll";
import { setUserkey } from "../mind";
import { BrainTrauma, registerTrauma, brainDamageLine, TRAUMA_TRAIT, type HearingArgs, type SpeechArgs } from "./traumas";
import type { BluespaceStream } from "./traumas_magic";
import { voiceOfGod } from "./internal_organs/vocal_cords";
import { newArt, type MartialArt } from "../combat/martial";
import { secludedLocation } from "../components/stationloving";
import { pick, prob, rand, capitalize } from "../util";
import { jsonStrings } from "../strings";
import { sayQuote, MAX_MESSAGE_LEN, cannotSendIC } from "../speech";
import { flickSpeechBubble, sayTest } from "../runechat";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";

// ---- special.dm: rare and somewhat beneficial, and the easiest to cure ----

class Godwoken extends BrainTrauma {
  override onLife() {
    const o = this.owner!;
    if (!prob(4)) return;
    const now = world.time;
    if (prob(33) && (o.stunnedUntil > now || o.isParalyzed() || o.unconsciousUntil > now)) this.speak("unstun", true);
    else if (prob(60) && o.health <= o.critThreshold) this.speak("heal", true);
    else if (prob(30) && o.intent === "harm") this.speak("aggressive");
    else this.speak("neutral", prob(25));
  }
  override onGain() {
    this.owner!.traits.add(Trait.Holy, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.Holy, TRAUMA_TRAIT);
    super.onLose(silent);
  }
  private speak(type: "unstun" | "heal" | "neutral" | "aggressive", includeOwner = false) {
    const o = this.owner!;
    const message = brainDamageLine(`god_${type}`);
    o.getTurf()?.playSound("sound/magic/clockwork/invoke_general.ogg", 200, true, 5);
    voiceOfGod(message, o, ["colossus", "yell"], 2.5, includeOwner, false);
  }
}

class BluespaceProphet extends BrainTrauma {
  private nextPortal = 0;
  override onLife() {
    const o = this.owner!;
    if (world.time <= this.nextPortal) return;
    this.nextPortal = world.time + 10000;
    const possible: Turf[] = [];
    for (const T of world.turfsInRange(o, 8)) {
      if (T.density) continue;
      if (T.contents.some((O) => O instanceof Obj && O.density)) continue;
      possible.push(T);
    }
    if (!possible.length) return;
    const first = pick(possible);
    const near = (T: Turf) => Math.max(Math.abs(T.x - first.x), Math.abs(T.y - first.y)) <= 3;
    const rest = possible.filter((T) => !near(T));
    if (!rest.length) return;
    const second = pick(rest);
    const a = world.spawn<BluespaceStream>("/obj/effect/hallucination/simple/bluespace_stream", first);
    const b = world.spawn<BluespaceStream>("/obj/effect/hallucination/simple/bluespace_stream", second);
    a.linkedTo = b;
    b.linkedTo = a;
    a.victim = o;
    b.victim = o;
  }
}

class PsychoticBrawling extends BrainTrauma {
  private psychoticBrawling: MartialArt | null = null;
  override onGain() {
    super.onGain();
    const o = this.owner!;
    // Martial arts are taught to humans: anyone else's on_gain() stops here, as the original's runtime does
    if (!(o instanceof Human)) return;
    const art = newArt("psychotic_brawling");
    this.psychoticBrawling = art;
    if (!art?.teach(o, true)) {
      this.owner!.toChat("<span class='notice'>But your martial knowledge keeps you grounded.</span>");
      this.qdel();
    }
  }
  override onLose(silent = false) {
    super.onLose(silent);
    const o = this.owner!;
    if (o instanceof Human) this.psychoticBrawling?.remove(o);
    this.psychoticBrawling = null;
  }
}

class Tenacity extends BrainTrauma {
  override onGain() {
    this.owner!.traits.add(Trait.NoSoftCrit, TRAUMA_TRAIT);
    this.owner!.traits.add(Trait.NoHardCrit, TRAUMA_TRAIT);
    super.onGain();
  }
  override onLose(silent = false) {
    this.owner!.traits.delete(Trait.NoSoftCrit, TRAUMA_TRAIT);
    this.owner!.traits.delete(Trait.NoHardCrit, TRAUMA_TRAIT);
    super.onLose(silent);
  }
}

/** Functional Cerebral Necrosis: now and then, the dead can be heard */
class DeathWhispers extends BrainTrauma {
  private active = false;
  override onLife() {
    if (!this.active && prob(2)) this.whispering();
  }
  override onLose(silent = false) {
    if (this.active) this.ceaseWhispering();
    super.onLose(silent);
  }
  private whispering() {
    this.owner!.traits.add(Trait.SixthSense, TRAUMA_TRAIT);
    this.active = true;
    this.addTimer(() => this.ceaseWhispering(), rand(50, 300) * 100);
  }
  private ceaseWhispering() {
    this.owner!.traits.delete(Trait.SixthSense, TRAUMA_TRAIT);
    this.active = false;
  }
}

class ExistentialCrisis extends BrainTrauma {
  private veil: Movable | null = null;
  private nextCrisis = 0;
  override onLife() {
    const o = this.owner!;
    if (!this.veil && world.time > this.nextCrisis && prob(3) && o.loc instanceof Turf) this.fadeOut();
  }
  override onLose(silent = false) {
    if (this.veil) this.fadeIn();
    super.onLose(silent);
  }
  private fadeOut() {
    if (this.veil) return;
    const o = this.owner!;
    const duration = rand(50, 450) * 100;
    this.veil = world.spawn<Movable>("/obj/effect/abstract/sync_holder/veil", o.dropLocation());
    o.toChat(`<span class='warning'>${pick(["You stop thinking for a moment. Therefore you are not.", "To be or not to be...", "Why exist?", "You stop keeping it real.", "Your grip on existence slips.", "Do you even exist?", "You simply fade away."])}</span>`);
    o.forceMove(this.veil);
    secludedLocation(o);
    this.nextCrisis = world.time + 60000;
    this.addTimer(() => this.fadeIn(), duration);
  }
  private fadeIn() {
    // The veil lets out what it holds when it goes
    this.veil?.qdel();
    this.veil = null;
    this.owner!.toChat("<span class='notice'>You fade back into reality.</span>");
    this.nextCrisis = world.time + 60000;
  }
}

registerTrauma("/datum/brain_trauma/special/godwoken", Godwoken);
registerTrauma("/datum/brain_trauma/special/bluespace_prophet", BluespaceProphet);
registerTrauma("/datum/brain_trauma/special/psychotic_brawling", PsychoticBrawling);
registerTrauma("/datum/brain_trauma/special/tenacity", Tenacity);
registerTrauma("/datum/brain_trauma/special/death_whispers", DeathWhispers);
registerTrauma("/datum/brain_trauma/special/existential_crisis", ExistentialCrisis);

/** pollCandidatesForMob(): the volunteers, unless the mob they'd take is gone by then */
async function pollCandidatesForMob(question: string, jobbanType: string | null, pollTime: number, M: Mob, ignoreCategory: string | null = null) {
  const candidates = await pollGhostCandidates(question, jobbanType, { pollTime, ignoreCategory });
  if (M.destroyed || !M.loc) return [];
  return candidates;
}

/** get_dist(): -1 when either is gone */
const getDist = (a: Atom | null, b: Atom | null) => {
  const A = a?.getTurf(), B = b?.getTurf();
  return A && B ? Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y)) : -1;
};

// ---- imaginary_friend.dm ----

/** /mob/camera/imaginary_friend: seen only by its friend (and itself), moving freely but never far */
export class ImaginaryFriend extends Mob {
  override type = "/mob/camera/imaginary_friend";
  override density = false;
  owner: Carbon | null = null;
  trauma: ImaginaryFriendTrauma | null = null;
  /** hidden: hidden from the host's sight */
  concealed = false;
  private friendMoveDelay = 0;
  /** human_image: the look only the friend and its host see */
  protected copied: Overlay[] = [];

  /** Initialize(mapload, _trauma) */
  setup(trauma: ImaginaryFriendTrauma) {
    this.trauma = trauma;
    this.owner = trauma.owner;
    if (this.owner) this.copyKnownLanguagesFrom(this.owner, true);
    this.setupFriend();
    this.actions.push(this.joinAction(), this.hideAction());
  }

  /** Show(): the image goes to the host unless hidden, and always to the friend, faded while hidden */
  visibleTo(m: Mob) {
    if (m === this) return true;
    return m === this.owner && !this.concealed;
  }

  override buildOverlays() {
    return this.copied;
  }

  /** A random name, and the look of a random job (get_flat_human_icon) */
  protected setupFriend() {
    const gender = pick(["male", "female"]);
    this.realName = this.name = randomName(gender);
    const model = world.spawn<Human>("/mob/living/carbon/human", null);
    const job = pick([...JOBS.values()]);
    if (job?.outfit) equipOutfit(model, job.outfit, { jobTitle: job.title });
    model.updateIcon();
    const look = model.appearance() as unknown as { icon: string; state: string; overlays?: Overlay[] };
    this.icon = look.icon;
    this.iconState = look.state;
    this.copied = look.overlays ?? [];
    model.qdel();
  }

  greet() {
    this.toChat(`<span class='notice'><b>You are the imaginary friend of ${e(this.owner?.name ?? "")}!</b></span>`);
    this.toChat("<span class='notice'>You are absolutely loyal to your friend, no matter what.</span>");
    this.toChat(`<span class='notice'>You cannot directly influence the world around you, but you can see what ${e(this.owner?.name ?? "")} cannot.</span>`);
  }

  /** Show() */
  show() {
    this.alpha = this.concealed ? 150 : 255;
    this.updateIcon();
  }

  /** say(): only the host hears it, and the dead */
  override say(message: string) {
    if (!message || cannotSendIC(this.client, message)) return;
    this.friendTalk(message);
  }

  private friendTalk(raw: string) {
    const message = capitalize(raw.replace(/[\n\t]/g, "#").slice(0, MAX_MESSAGE_LEN).trim());
    const owner = this.owner;
    if (!message || !owner) return;
    log(LogCategory.Say, `${keyName(this)} (imaginary friend): ${message}`);
    const quoted = sayQuote(this, message, [], null);
    const rendered = `<span class='game say'><span class='name'>${e(this.name)}</span> <span class='message'>${quoted}</span></span>`;
    const deadRendered = `<span class='game say'><span class='name'>${e(this.name)} (Imaginary friend of ${e(owner.name)})</span> <span class='message'>${quoted}</span></span>`;
    owner.toChat(rendered);
    this.toChat(rendered);
    // The speech bubble
    if (owner.client) flickSpeechBubble(this, `default${sayTest(message)}`, [owner]);
    for (const M of world.mobs) if (M instanceof Observer || M.stat === Stat.Dead) M.toChat(`${followLink(owner)} ${deadRendered}`);
  }

  /** Move(): a step a tick, and back to the host if more than nine tiles away */
  override relayMove(dir: number) {
    if (world.time < this.friendMoveDelay) return;
    if (getDist(this, this.owner) > 9) {
      this.recall();
      this.friendMoveDelay = world.time + 1000;
      return;
    }
    const T = this.getTurf();
    if (!T) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(T.x + dx, T.y + dy, T.z);
    if (dest) this.friendMove(dest);
    this.friendMoveDelay = world.time + 100;
  }

  /** forceMove(): straight there, facing the way it went */
  private friendMove(destination: Atom) {
    const T = this.getTurf();
    if (T) this.dir = dirTo(T.x, T.y, destination.x, destination.y) || this.dir;
    this.forceMove(destination);
    this.show();
  }

  /** recall(): back inside the host's head */
  recall() {
    if (!this.owner || this.loc === this.owner) return false;
    this.friendMove(this.owner);
    return true;
  }

  private joinAction(): MobAction {
    return { id: "imaginary_join", name: "Join", desc: "Join your owner, following them from inside their mind.", icon: "icons/mob/actions/actions_minor_antag", state: "join", bg: "bg_revenant", use: () => void this.recall() };
  }

  private hideAction(): MobAction {
    const action: MobAction = {
      id: "imaginary_hide", name: "Hide", desc: "Hide yourself from your owner's sight.", icon: "icons/mob/actions/actions_minor_antag", state: "hide", bg: "bg_revenant",
      use: () => {
        this.concealed = !this.concealed;
        this.show();
        // update_status()
        action.name = this.concealed ? "Show" : "Hide";
        action.desc = this.concealed ? "Become visible to your owner." : "Hide yourself from your owner's sight.";
        action.state = this.concealed ? "unhide" : "hide";
        this.updateHud();
      },
    };
    return action;
  }
}

/** /mob/camera/imaginary_friend/trapped: the body's previous owner */
class TrappedFigment extends ImaginaryFriend {
  override type = "/mob/camera/imaginary_friend/trapped";
  override greet() {
    this.toChat("<span class='notice'><b>You have managed to hold on as a figment of the new host's imagination!</b></span>");
    this.toChat("<span class='notice'>All hope is lost for you, but at least you may interact with your host. You do not have to be loyal to them.</span>");
    this.toChat("<span class='notice'>You cannot directly influence the world around you, but you can see what the host cannot.</span>");
  }
  protected override setupFriend() {
    this.realName = this.name = `${this.owner?.realName ?? ""}?`;
    this.icon = "icons/mob/lavaland/lavaland_monsters";
    this.iconState = "curseblob";
    this.copied = [];
  }
}

/** /datum/brain_trauma/special/imaginary_friend */
export class ImaginaryFriendTrauma extends BrainTrauma {
  friend: ImaginaryFriend | null = null;
  friendInitialized = false;
  protected friendType = "/mob/camera/imaginary_friend";

  override onGain() {
    const M = this.owner!;
    if (M.stat === Stat.Dead || !M.client) {
      this.qdel();
      return;
    }
    super.onGain();
    this.makeFriend();
    void this.getGhost();
  }

  override onLife() {
    if (getDist(this.owner, this.friend) > 9) this.friend?.recall();
    if (!this.friend) {
      this.qdel();
      return;
    }
    // A reroll is queued every tick the friend is away, as in the original
    if (!this.friend.client && this.friendInitialized) this.addTimer(() => this.rerollFriend(), 60000);
  }

  /** The friend goes down with the ship */
  override onDeath() {
    this.qdel();
  }

  override onLose(silent = false) {
    super.onLose(silent);
    this.dropFriend();
  }

  protected dropFriend() {
    const f = this.friend;
    this.friend = null;
    if (!f || f.destroyed) return;
    if (f.client) f.ghostize(false);
    f.qdel();
  }

  /** If the friend goes afk, make a brand new friend. Plenty of fish in the sea of imagination */
  protected rerollFriend() {
    // Reconnected
    if (this.friend?.client) return;
    this.friendInitialized = false;
    this.dropFriend();
    this.makeFriend();
    void this.getGhost();
  }

  protected makeFriend() {
    const f = world.spawn<ImaginaryFriend>(this.friendType, this.owner!.getTurf());
    f.setup(this);
    this.friend = f;
  }

  protected async getGhost() {
    const friend = this.friend!;
    const candidates = await pollCandidatesForMob(`Do you want to play as ${this.owner?.name}'s imaginary friend?`, "pAI", 7500, friend, "imaginary_friend");
    if (this.destroyed) return;
    if (candidates.length) {
      setUserkey(this.friend!, pick(candidates).userkey);
      this.friendInitialized = true;
    } else this.qdel();
  }
}

/** /datum/brain_trauma/special/imaginary_friend/trapped_owner: like an imaginary friend, but more of a mind prison */
export class TrappedOwner extends ImaginaryFriendTrauma {
  protected override friendType = "/mob/camera/imaginary_friend/trapped";
  /** No rerolling: it's just the last owner's hell */
  protected override rerollFriend() {
    if (this.friend?.client) return;
    this.friendInitialized = false;
    this.dropFriend();
    this.qdel();
  }
  /** No randoms */
  protected override async getGhost() {}
}

registerTrauma("/datum/brain_trauma/special/imaginary_friend", ImaginaryFriendTrauma);
registerTrauma("/datum/brain_trauma/special/imaginary_friend/trapped_owner", TrappedOwner);

// ---- split_personality.dm ----

enum Controller {
  Owner = 0,
  Stranger = 1,
}

/** /datum/brain_trauma/severe/split_personality */
class SplitPersonalityTrauma extends BrainTrauma {
  currentController = Controller.Owner;
  /** To prevent personalities deleting themselves while we wait for ghosts; nothing ever sets it */
  readonly initialized = false;
  /** There's two so they can swap without overwriting */
  strangerBackseat: SplitPersonality | null = null;
  ownerBackseat: SplitPersonality | null = null;

  override onGain() {
    // No use assigning people to a corpse
    if (this.owner!.stat === Stat.Dead) {
      this.qdel();
      return;
    }
    super.onGain();
    this.makeBackseats();
    void this.getGhost();
  }

  protected makeBackseats() {
    this.strangerBackseat = makeBackseat("/mob/living/split_personality", this);
    this.ownerBackseat = makeBackseat("/mob/living/split_personality", this);
  }

  protected async getGhost() {
    const owner = this.owner!;
    const seat = this.strangerBackseat!;
    const candidates = await pollCandidatesForMob(`Do you want to play as ${owner.name}'s split personality?`, "pAI", 7500, seat, "split_personality");
    if (this.destroyed) return;
    if (candidates.length) {
      setUserkey(seat, pick(candidates).userkey);
      log(LogCategory.Game, `${keyName(seat)} became ${keyName(owner)}'s split personality.`);
      messageAdminsHtml(`${e(keyName(seat))} became ${e(keyName(owner))}'s split personality.`);
    } else this.qdel();
  }

  override onLife() {
    if (this.owner!.stat === Stat.Dead) {
      if (this.currentController !== Controller.Owner) this.switchPersonalities();
      this.qdel();
    } else if (prob(3)) this.switchPersonalities();
  }

  override onLose(silent = false) {
    // It would be funny to cure a guy only to be left with the other personality, but it seems too cruel
    if (this.currentController !== Controller.Owner) this.switchPersonalities();
    for (const seat of [this.strangerBackseat, this.ownerBackseat]) {
      if (!seat || seat.destroyed) continue;
      if (seat.client) seat.ghostize(false);
      seat.qdel();
    }
    this.strangerBackseat = null;
    this.ownerBackseat = null;
    super.onLose(silent);
  }

  /** switch_personalities(): the body's mind to the free back seat, and the waiting one into the body */
  switchPersonalities() {
    const owner = this.owner;
    const stranger = this.strangerBackseat, ownerSeat = this.ownerBackseat;
    if (!owner || owner.destroyed || owner.stat === Stat.Dead || !stranger || stranger.destroyed || !ownerSeat || ownerSeat.destroyed) return;
    const currentBackseat = this.currentController === Controller.Owner ? stranger : ownerSeat;
    const freeBackseat = this.currentController === Controller.Owner ? ownerSeat : stranger;
    log(LogCategory.Game, `${keyName(currentBackseat)} assumed control of ${keyName(owner)} due to ${this.name}. (Original owner: ${this.currentController === Controller.Owner ? owner.userkey : currentBackseat.userkey})`);
    owner.toChat("<span class='userdanger'>You feel your control being taken away... your other personality is in charge now!</span>");
    currentBackseat.toChat("<span class='userdanger'>You manage to take control of your body!</span>");
    // Body to backseat
    const bodyUserkey = owner.userkey;
    setUserkey(freeBackseat, bodyUserkey);
    freeBackseat.name = owner.name;
    if (owner.mind) freeBackseat.mind = owner.mind;
    // Backseat to body
    setUserkey(owner, currentBackseat.userkey);
    owner.mind = currentBackseat.mind;
    this.currentController = this.currentController === Controller.Owner ? Controller.Stranger : Controller.Owner;
  }
}

/** /datum/brain_trauma/severe/split_personality/brainwashing: the second mind takes over only on hearing its codeword */
class BrainwashingTrauma extends SplitPersonalityTrauma {
  readonly codeword: string;
  /** Never set from the constructor's argument, as in the original */
  readonly objective: string | null = null;
  constructor(type: string, _brain?: unknown, _permanent?: unknown, codeword?: string, _objective?: string) {
    super(type);
    if (codeword) this.codeword = codeword;
    else {
      const ion = jsonStrings<Record<string, string[]>>("ion_laws.json");
      const words = new Set(["ionabstract", "ionobjects", "ionadjectives", "ionthreats", "ionfood", "iondrinks"].flatMap((k) => ion[k] ?? []));
      this.codeword = pick([...words]);
    }
  }
  override onGain() {
    super.onGain();
    const traitorBackseat = this.strangerBackseat as TraitorSplitPersonality | null;
    if (!traitorBackseat) return;
    traitorBackseat.codeword = this.codeword;
    traitorBackseat.objective = this.objective;
  }
  protected override makeBackseats() {
    this.strangerBackseat = makeBackseat("/mob/living/split_personality/traitor", this);
    this.ownerBackseat = makeBackseat("/mob/living/split_personality", this);
  }
  protected override async getGhost() {
    const seat = this.strangerBackseat!;
    const candidates = await pollCandidatesForMob(`Do you want to play as ${this.owner?.name}'s brainwashed mind?`, null, 7500, seat);
    if (this.destroyed) return;
    if (candidates.length) setUserkey(seat, pick(candidates).userkey);
    else this.qdel();
  }
  /** No random switching */
  override onLife() {}
  override handleHearing(hearing: HearingArgs) {
    const o = this.owner!;
    if (o.hasTrait(Trait.Deaf) || o === hearing.speaker) return;
    if (!hearing.message.toLowerCase().includes(this.codeword.toLowerCase())) return;
    this.heardCodeword = true;
    this.addTimer(() => this.switchPersonalities(), 1000);
  }
  private heardCodeword = false;
  /** replacetext(message, codeword, "<span class='warning'>[codeword]</span>") */
  override markHeard(escaped: string) {
    if (!this.heardCodeword) return escaped;
    this.heardCodeword = false;
    const word = e(this.codeword);
    return escaped.split(word).join(`<span class='warning'>${word}</span>`);
  }
  override handleSpeech(speech: SpeechArgs) {
    // Oh hey, did you want to tell people about the secret word to bring you back?
    if (speech.text.toLowerCase().includes(this.codeword.toLowerCase())) speech.text = "";
  }
}

registerTrauma("/datum/brain_trauma/severe/split_personality", SplitPersonalityTrauma);
registerTrauma("/datum/brain_trauma/severe/split_personality/brainwashing", BrainwashingTrauma);

/** new /mob/living/split_personality(owner, src) */
function makeBackseat(type: string, trauma: SplitPersonalityTrauma) {
  const owner = trauma.owner!;
  const seat = world.spawn<SplitPersonality>(type, owner);
  seat.body = owner;
  seat.name = seat.realName = owner.realName;
  seat.trauma = trauma;
  seat.eye = owner;
  return seat;
}

/** /mob/living/split_personality: the back seat, which sees through the body's eyes and can do nothing */
export class SplitPersonality extends Mob {
  override type = "/mob/living/split_personality";
  override density = false;
  body: Carbon | null = null;
  trauma: SplitPersonalityTrauma | null = null;

  override life(seconds: number) {
    // In case trauma deletion doesn't already do it
    if (!this.body || this.body.destroyed) {
      this.qdel();
      return;
    }
    const trauma = this.trauma;
    if (!trauma) return;
    if (this.body.stat === Stat.Dead && trauma.ownerBackseat === this) {
      trauma.switchPersonalities();
      trauma.qdel();
    }
    // If one of the two ghosts, the other one stays permanently
    if (!this.body.client && trauma.initialized) {
      trauma.switchPersonalities();
      trauma.qdel();
    }
    super.life(seconds);
  }

  login() {
    this.toChat("<span class='notice'>As a split personality, you cannot do anything but observe. However, you will eventually gain control of your body, switching places with the current personality.</span>");
    this.toChat("<span class='warning'><b>Do not commit suicide or put the body in a deadly position. Behave like you care about it as much as the owner.</b></span>");
  }

  override relayMove() {}

  override say(_message: string) {
    this.toChat("<span class='warning'>You cannot speak, your other self is controlling your body!</span>");
  }

  override emote() {}
}

/** /mob/living/split_personality/traitor */
class TraitorSplitPersonality extends SplitPersonality {
  override type = "/mob/living/split_personality/traitor";
  objective: string | null = null;
  codeword = "";
  override login() {
    super.login();
    this.toChat("<span class='notice'>As a brainwashed personality, you cannot do anything yet but observe. However, you may gain control of your body if you hear the special codeword, switching places with the current personality.</span>");
    this.toChat(`<span class='notice'>Your activation codeword is: <b>${e(this.codeword)}</b></span>`);
    if (this.objective) this.toChat(`<span class='notice'>Your master left you an objective: <b>${e(this.objective)}</b>. Follow it at all costs when in control.</span>`);
  }
}

// Login(): the friend's greeting and image, the back seat's rules
world.events.on("mobLogin", (mob: Mob) => {
  if (mob instanceof ImaginaryFriend) {
    mob.greet();
    mob.show();
  } else if (mob instanceof SplitPersonality) mob.login();
});

registerType("/mob/camera/imaginary_friend", ImaginaryFriend);
registerType("/mob/camera/imaginary_friend/trapped", TrappedFigment);
registerType("/mob/living/split_personality", SplitPersonality);
registerType("/mob/living/split_personality/traitor", TraitorSplitPersonality);
