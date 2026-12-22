// The blob overmind (modules/antagonists/blob/overmind.dm, powers.dm, blob.dm, _onclick/overmind.dm and
// _onclick/hud/blob_overmind.dm): a floating camera that places a core, then expands, attacks and builds from it.
// Reaching critical mass (blobwincount legit blobs) ends the round.
import { onStage, stage, type Stage } from "../../events/stage";
import { PASSBLOB } from "../../../engine/movable";
import type { HudPacket } from "@vmstation/shared";
import { world } from "../../../engine/world";
import { soundToPlayingPlayers } from "../../../engine/sound";
import { escapeHtml as e } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import { Mob, Stat, type ClickParams } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import type { Player } from "../../../net/player";
import { Living } from "../../mobs/living";
import { transferMind } from "../../mobs/observer";
import { SSticker } from "../../ticker";
import { SSshuttle } from "../../shuttle/emergency";
import { priorityAnnounce, setSecurityLevel, messageAdminsHtml } from "../../announce";
import { SpecialRole } from "../roles";
import { pollGhostCandidates } from "../../ghost_poll";
import { prompts } from "../../input";
import { addVerb } from "../../verbs";
import { AntagDatum, registerAntag } from "../antag";
import { Objective } from "../objective";
import { landmarks } from "../../jobs";
import { log, LogCategory } from "../../../log";
import { pick, rand, shuffle, displayTimeText } from "../../util";
import { overminds, blobNodes, blobs, BLOB_REROLL_TIME, BLOB_SPREAD_COST, BLOB_ATTACK_REFUND, BLOB_REFLECTOR_COST, ROLE_BLOB } from "./globals";
import { BlobStrain, makeStrain, validBlobstrains, strainName, factionOf } from "./strains";
import { BlobStructure, BlobCore, BlobNode, BlobFactory, BlobShield, SSblobProcessing } from "./structures";
import { BlobSpore, Blobbernaut, sendBlobTelepathy } from "./mobs";
import type { BlobMob } from "./mobs";
import type { BlobResource } from "./structures";
import { mindOf } from "../../mind";
import { cannotSendIC } from "../../speech";

/** What becomes of a ship that has been eaten (frontier/aboard.ts) */
export const blobHooks = { consumed: (_by: Overmind, _home: Stage): void => {} };
/** CLICK_CD_MELEE and CLICK_CD_RAPID, in deciseconds */
const CLICK_CD_MELEE = 8;
const CLICK_CD_RAPID = 2;
const INVISIBILITY_OBSERVER = 60;

type ScreenObj = NonNullable<HudPacket["screenObjs"]>[number];

export class Overmind extends Mob {
  override type = "/mob/camera/blob";
  override density = false;
  /** The overmind's core */
  blobCore: BlobCore | null = null;
  blobPoints = 0;
  maxBlobPoints = 100;
  lastAttack = 0;
  blobstrain!: BlobStrain;
  blobMobs = new Set<BlobMob>();
  resourceBlobs = new Set<BlobResource>();
  /** One free strain reroll */
  freeStrainRerolls = 1;
  /** When the strain was last rerolled, for giving back free rerolls */
  lastRerollTime = 0;
  /** Whether resource and factory blobs need a node or the core nearby */
  nodesRequired = 1;
  placed = 0;
  /** A minute to get its bearings before it may place the core */
  manualplaceMinTime = 600;
  /** Six minutes, as long as should be needed */
  autoplaceMaxTime = 3600;
  blobsLegit = new Set<BlobStructure>();
  /** The biggest it got before dying */
  maxCount = 0;
  blobwincount = 400;
  /** Where it was let loose, on the frontier: one ship, or the old station (events/stage.ts) */
  home = stage();
  victoryInProgress = false;
  rerolling = false;
  override faction = [ROLE_BLOB];
  /** Initialize()'s starting_points */
  startingPoints = 60;

  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_OBSERVER;
    this.seeInvisible = INVISIBILITY_OBSERVER;
    this.icon = "icons/mob/cameramob";
    this.iconState = "marker";
    this.sight = 16 | 4 | 8;
    this.passFlags |= PASSBLOB;
    this.layer = 5;
    // A ship is a good deal smaller than the station
    const floors = this.home?.floors();
    if (floors) this.blobwincount = Math.min(this.blobwincount, Math.ceil(floors.length * 0.5));
    world.mobs.add(this);
    this.validateLocation();
    this.blobPoints = this.startingPoints;
    this.manualplaceMinTime += world.time;
    this.autoplaceMaxTime += world.time;
    overminds.add(this);
    const newName = `Blob Overmind (${rand(1, 999)})`;
    this.name = newName;
    this.realName = newName;
    this.lastAttack = world.time;
    this.setStrain(pick(validBlobstrains()));
    this.color = this.blobstrain.complementaryColor;
    this.blobCore?.updateIcon();
    SSshuttle.registerHostileEnvironment(this);
    SSblobProcessing.processing.add(this);
  }

  /** validate_location(): an overmind somewhere invalid moves to a blob start */
  validateLocation() {
    let T = this.getTurf();
    if (!this.isValidTurf(T)) {
      for (const L of shuffle(landmarks("/obj/effect/landmark/blobstart"))) {
        const lt = L.getTurf();
        if (this.isValidTurf(lt)) {
          T = lt;
          break;
        }
      }
    }
    if (T) this.forceMove(T);
  }

  /** set_strain(): swap to a new strain, telling the overmind if it had one before */
  setStrain(newStrain: string | BlobStrain) {
    const hadStrain = !!this.blobstrain;
    this.blobstrain?.onLose();
    const made = typeof newStrain === "string" ? makeStrain(newStrain, this) : newStrain;
    if (!made) return;
    made.overmind = this;
    this.blobstrain = made;
    made.onGain();
    if (hadStrain) {
      const s = this.blobstrain;
      this.toChat(`Your strain is now: <b><font color="${s.color}">${e(s.name)}</b></font>!`);
      this.toChat(`The <b><font color="${s.color}">${e(s.name)}</b></font> strain ${e(s.description)}`);
      if (s.effectdesc) this.toChat(`The <b><font color="${s.color}">${e(s.name)}</b></font> strain ${e(s.effectdesc)}`);
    }
  }

  /** is_valid_turf(): a station turf that isn't space, in an area the blob may claim */
  isValidTurf(T: Turf | null | undefined): T is Turf {
    if (!T) return false;
    const A = T.area as { blobAllowed?: boolean } | undefined;
    if (A?.blobAllowed === false) return false;
    if (!(this.home?.has(T) ?? world.levelsWithTrait("station").some((l) => l.z === T.z))) return false;
    return !T.isType("/turf/open/space");
  }

  process() {
    if (!this.blobCore) {
      if (!this.placed) {
        if (this.manualplaceMinTime && world.time >= this.manualplaceMinTime) {
          this.toChat("<b><span class='big'><font color=\"#EE4000\">You may now place your blob core.</font></span></b>");
          this.toChat(`<span class='big'><font color="#EE4000">You will automatically place your blob core in ${displayTimeText(this.autoplaceMaxTime - world.time)}.</font></span>`);
          this.manualplaceMinTime = 0;
        }
        if (this.autoplaceMaxTime && world.time >= this.autoplaceMaxTime) this.placeBlobCore(1);
      } else this.qdel();
    } else if (!this.victoryInProgress && this.blobsLegit.size >= this.blobwincount) {
      this.victoryInProgress = true;
      onStage(this.home, () => priorityAnnounce("Biohazard has reached critical mass. Station loss is imminent.", "Biohazard Alert"));
      if (!this.home?.floors()) setSecurityLevel("delta");
      this.maxBlobPoints = Infinity;
      this.blobPoints = Infinity;
      this.addTimer(() => void this.victory(), 450);
    } else if (!this.freeStrainRerolls && this.lastRerollTime + BLOB_REROLL_TIME < world.time) {
      this.toChat("<b><span class='big'><font color=\"#EE4000\">You have gained another free strain re-roll.</font></span></b>");
      this.freeStrainRerolls = 1;
    }
    if (!this.victoryInProgress && this.maxCount < this.blobsLegit.size) this.maxCount = this.blobsLegit.size;
  }

  /** victory(): the alarm, then everyone on the station who isn't blob dies into spores, and the station is blob */
  async victory() {
    const home = this.home?.floors() ? this.home : null;
    if (home) onStage(home, () => priorityAnnounce("Containment has failed.", "Biohazard Alert", "sound/machines/alarm"));
    else soundToPlayingPlayers("sound/machines/alarm.ogg");
    await new Promise<void>((resolve) => this.addTimer(resolve, 100));
    const stationZ = new Set(world.levelsWithTrait("station").map((l) => l.z));
    for (const L of [...world.mobs]) {
      if (!(L instanceof Living) || L.destroyed) continue;
      const T = L.getTurf();
      if (!T || !(home ? home.has(T) : stationZ.has(T.z))) continue;
      if (L.passFlags & PASSBLOB) continue;
      const A = T.area as { blobAllowed?: boolean } | undefined;
      if (A?.blobAllowed === false) continue;
      if (!factionOf(L).includes(ROLE_BLOB)) {
        L.playSound("sound/effects/splat.ogg", 50, true);
        L.death();
        world.spawn("/mob/living/simple_animal/hostile/blob/blobspore", T);
      } else L.fullyHeal();
    }
    const B = blobAntagOf(this);
    if (B) for (const o of B.objectives) if (o instanceof BlobTakeoverObjective) o.completed = true;
    // On the frontier a ship can be lost and the round go on
    if (home) return blobHooks.consumed(this, home);
    // Every station area the blob may claim becomes blob
    const seen = new Set<unknown>();
    for (const z of stationZ) {
      const lvl = world.level(z);
      if (!lvl) continue;
      for (let x = 1; x <= lvl.width; x++) for (let y = 1; y <= lvl.height; y++) {
        const A = world.turfAt(x, y, z)?.area as (Atom & { blobAllowed?: boolean }) | undefined;
        if (!A || seen.has(A)) continue;
        seen.add(A);
        if (A.blobAllowed === false || A.type.startsWith("/area/space")) continue;
        A.color = this.blobstrain.color;
        A.name = "blob";
        A.icon = "icons/mob/blob";
        A.iconState = "blob_shield";
        A.layer = 3.7;
        A.invisibility = 0;
        A.updateIcon();
      }
    }
    world.broadcast(`<B>${e(this.realName)} consumed the station in an unstoppable tide!</B>`);
    if (SSticker.phase === "playing") SSticker.endRound(`${this.realName} consumed the station in an unstoppable tide!`);
  }

  override destroy() {
    for (const B of blobs) {
      if (B.overmind !== this) continue;
      // Reset anything that was ours
      B.overmind = null;
      B.updateIcon();
    }
    for (const BM of this.blobMobs) {
      BM.overmind = null;
      BM.updateIcons();
    }
    overminds.delete(this);
    SSshuttle.clearHostileEnvironment(this);
    SSblobProcessing.processing.delete(this);
    world.mobs.delete(this);
    super.destroy();
  }

  /** Login() */
  override possessedBy(player: Player) {
    super.possessedBy(player);
    this.toChat("<span class='notice'>You are the overmind!</span>");
    this.blobHelp();
    this.updateHealthHud();
    this.addPoints(0);
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.blobstrain) out.push(`Its strain is <font color="${this.blobstrain.color}">${e(this.blobstrain.name)}</font>.`);
    return out;
  }

  /** update_health_hud(): the core's integrity, here and on every blobbernaut */
  updateHealthHud() {
    this.updateHud();
    for (const B of this.blobMobs) if (B instanceof Blobbernaut) B.updateHud();
  }

  /** add_points() */
  addPoints(points: number) {
    this.blobPoints = Math.max(0, Math.min(this.blobPoints + points, this.maxBlobPoints));
    this.updateHud();
  }

  override say(message: string) {
    if (!message || cannotSendIC(this.client, message) || this.stat) return;
    this.blobTalk(message);
  }

  blobTalk(message: string) {
    message = message.trim().slice(0, 1024);
    if (!message) return;
    log(LogCategory.Say, `${this.userkey}/${this.name} (blob): ${message}`);
    const verb = message.endsWith("!") ? "exclaims" : message.endsWith("?") ? "asks" : "says";
    const rendered = `<span class='big'><font color="#EE4000"><b>[Blob Telepathy] ${e(this.name)}(<font color="${this.blobstrain.color}">${e(this.blobstrain.name)}</font>)</b> ${verb}, "${e(message)}"</font></span>`;
    sendBlobTelepathy(rendered, this);
  }

  override blobAct() {}

  override statTabs() {
    const lines: [string, string][] = [];
    if (this.blobCore) {
      lines.push(["Core Health", String(this.blobCore.objIntegrity)]);
      lines.push(["Power Stored", `${this.blobPoints}/${this.maxBlobPoints}`]);
      lines.push(["Blobs to Win", `${this.blobsLegit.size}/${this.blobwincount}`]);
    }
    if (this.freeStrainRerolls) lines.push(["", `You have ${this.freeStrainRerolls} Free Strain Reroll${this.freeStrainRerolls === 1 ? "" : "s"} Remaining`]);
    if (!this.placed) {
      if (this.manualplaceMinTime) lines.push(["Time Before Manual Placement", String(Math.max(Math.round((this.manualplaceMinTime - world.time) * 0.1 * 10) / 10, 0))]);
      lines.push(["Time Before Automatic Placement", String(Math.max(Math.round((this.autoplaceMaxTime - world.time) * 0.1 * 10) / 10, 0))]);
    }
    return [{ name: "Status", lines }];
  }

  /** Move(): once placed it stays within a tile of its blob; before that, anywhere but space and shuttles */
  override relayMove(dir: number) {
    const NewLoc = this.getTurf()?.getStep(dir);
    this.dir = dir;
    if (!NewLoc) return;
    if (this.placed) {
      let near = false;
      for (const B of world.inRange(NewLoc, 1)) if (B.isType("/obj/structure/blob")) near = true;
      if (!near) return;
    } else {
      const A = NewLoc.area as { type?: string } | undefined;
      if (NewLoc.isType("/turf/open/space") || A?.type?.startsWith("/area/shuttle")) return;
    }
    this.glideMs = 50;
    this.setLoc(NewLoc, true);
    this.nextStep = world.time + 0.5;
  }
  override canMove() {
    return true;
  }

  // ---------------------------------------------------------------- powers.dm

  /** can_buy() */
  canBuy(cost = 15): boolean {
    if (this.blobPoints < cost) {
      this.toChat(`<span class='warning'>You cannot afford this, you need at least ${cost} resources!</span>`);
      return false;
    }
    this.addPoints(-cost);
    return true;
  }

  /**
   * place_blob_core(): placement_override 0 is the player placing it (out of sight, after the first minute), 1 is the
   * automatic placement at a random blob start, and -1 moves an existing core here
   */
  placeBlobCore(placementOverride: number, popOverride = false): boolean {
    if (this.placed && placementOverride !== -1) return true;
    if (!placementOverride) {
      if (!popOverride) {
        for (const M of world.inRange(this, 7)) {
          if (!(M instanceof Living) || factionOf(M).includes(ROLE_BLOB)) continue;
          if (M.client) {
            this.toChat("<span class='warning'>There is someone too close to place your blob core!</span>");
            return false;
          }
        }
        for (const M of world.mobsInView(this, 13)) {
          if (!(M instanceof Living) || factionOf(M).includes(ROLE_BLOB)) continue;
          if (M.client) {
            this.toChat("<span class='warning'>Someone could see your blob core from here!</span>");
            return false;
          }
        }
      }
      const T = this.getTurf();
      if (!T || T.density) {
        this.toChat("<span class='warning'>This spot is too dense to place a blob core on!</span>");
        return false;
      }
      for (const O of [...T.contents]) {
        if (!O.isType("/obj")) continue;
        if (O.isType("/obj/structure/blob")) {
          if (O.isType("/obj/structure/blob/normal")) O.qdel();
          else {
            this.toChat("<span class='warning'>There is already a blob here!</span>");
            return false;
          }
        } else if (O.density) {
          this.toChat("<span class='warning'>This spot is too dense to place a blob core on!</span>");
          return false;
        }
      }
      if (!popOverride && world.time <= this.manualplaceMinTime && world.time <= this.autoplaceMaxTime) {
        this.toChat("<span class='warning'>It is too early to place your blob core!</span>");
        return false;
      }
    } else if (placementOverride === 1) {
      const starts = landmarks("/obj/effect/landmark/blobstart");
      const T = starts.length ? pick(starts).getTurf() : null;
      if (T) this.forceMove(T);
    }
    if (this.placed && this.blobCore) this.blobCore.forceMove(this.getTurf()!);
    else {
      const core = world.spawn<BlobCore>("/obj/structure/blob/core", this.getTurf(), { overmind: this, placed: true });
      this.blobCore = core;
      core.updateIcon();
    }
    this.updateHealthHud();
    this.placed = 1;
    return true;
  }

  /** Jump to Core */
  transportCore() {
    const t = this.blobCore?.getTurf();
    if (t) this.forceMove(t);
  }

  /** Jump to Node */
  async jumpToNode() {
    if (!blobNodes.length) return;
    const nodes = new Map<string, BlobNode>();
    blobNodes.forEach((B, i) => nodes.set(`Blob Node #${i + 1} (${B.getTurf()?.area?.name ?? "Unknown"})`, B));
    const choice = await prompts.choose(this, "Choose a node to jump to.", [...nodes.keys()]);
    const chosen = choice ? nodes.get(choice) : undefined;
    const t = chosen && !chosen.destroyed ? chosen.getTurf() : null;
    if (t) this.forceMove(t);
  }

  /** createSpecial(): turn a normal blob into a special one, away from others of its kind */
  createSpecial(price: number, type: string, nearEquals: number, needsNode: boolean, T: Turf | null = null): BlobStructure | null {
    T ??= this.getTurf();
    if (!T) return null;
    const B = T.contents.find((c) => c instanceof BlobStructure) as BlobStructure | undefined;
    if (!B) {
      this.toChat("<span class='warning'>There is no blob here!</span>");
      return null;
    }
    if (!B.isType("/obj/structure/blob/normal")) {
      this.toChat("<span class='warning'>Unable to use this blob, find a normal one.</span>");
      return null;
    }
    if (needsNode && this.nodesRequired) {
      const node = [...world.inRange(T, 3)].some((a) => a !== T && a.isType("/obj/structure/blob/node"));
      const core = [...world.inRange(T, 4)].some((a) => a !== T && a.isType("/obj/structure/blob/core"));
      if (!node && !core) {
        this.toChat("<span class='warning'>You need to place this blob closer to a node or core!</span>");
        return null;
      }
    }
    if (nearEquals) {
      for (const L of world.inRange(T, nearEquals)) {
        if (L !== B && L.type === type) {
          this.toChat(`<span class='warning'>There is a similar blob nearby, move more than ${nearEquals} tiles away from it!</span>`);
          return null;
        }
      }
    }
    if (!this.canBuy(price)) return null;
    return B.changeTo(type, this);
  }

  /** Toggle Node Requirement */
  toggleNodeReq() {
    this.nodesRequired = this.nodesRequired ? 0 : 1;
    if (this.nodesRequired) this.toChat("<span class='warning'>You now require a nearby node or core to place factory and resource blobs.</span>");
    else this.toChat("<span class='warning'>You no longer require a nearby node or core to place factory and resource blobs.</span>");
  }

  /** Create/Upgrade Shield Blob: a shield, or a shield made reflective */
  createShield(T: Turf | null = null) {
    T ??= this.getTurf();
    const S = T?.contents.find((c) => c instanceof BlobShield) as BlobShield | undefined;
    if (S) {
      if (!this.canBuy(BLOB_REFLECTOR_COST)) return;
      if (S.objIntegrity < S.maxIntegrity * 0.5) {
        this.addPoints(BLOB_REFLECTOR_COST);
        this.toChat("<span class='warning'>This shield blob is too damaged to be modified properly!</span>");
        return;
      }
      this.toChat("<span class='warning'>You secrete a reflective ooze over the shield blob, allowing it to reflect projectiles at the cost of reduced integrity.</span>");
      S.changeTo("/obj/structure/blob/shield/reflective", this);
    } else this.createSpecial(15, "/obj/structure/blob/shield", 0, false, T);
  }

  createResource() {
    this.createSpecial(40, "/obj/structure/blob/resource", 4, true);
  }
  createNode() {
    this.createSpecial(50, "/obj/structure/blob/node", 5, false);
  }
  createFactory() {
    this.createSpecial(60, "/obj/structure/blob/factory", 7, true);
  }

  /** Create Blobbernaut: a factory polls the ghosts for someone to fill a blobbernaut */
  async createBlobbernaut() {
    const T = this.getTurf();
    const B = T?.contents.find((c) => c instanceof BlobFactory) as BlobFactory | undefined;
    if (!B) {
      this.toChat("<span class='warning'>You must be on a factory blob!</span>");
      return;
    }
    // One per factory
    if (B.naut) {
      this.toChat("<span class='warning'>This factory blob is already sustaining a blobbernaut.</span>");
      return;
    }
    if (B.objIntegrity < B.maxIntegrity * 0.5) {
      this.toChat("<span class='warning'>This factory blob is too damaged to sustain a blobbernaut.</span>");
      return;
    }
    if (!this.canBuy(40)) return;
    // A placeholder, so a second one can't be started meanwhile
    B.naut = true;
    this.toChat("<span class='notice'>You attempt to produce a blobbernaut.</span>");
    // Players must answer rapidly
    const candidates = await pollGhostCandidates(`Do you want to play as a ${this.blobstrain.name} blobbernaut?`, SpecialRole.Blob, { beSpecialFlag: SpecialRole.Blob, pollTime: 50 });
    if (!candidates.length || B.destroyed) {
      this.toChat("<span class='warning'>You could not conjure a sentience for your blobbernaut. Your points have been refunded. Try again later.</span>");
      this.addPoints(40);
      if (!B.destroyed) B.naut = null;
      return;
    }
    // A factory that made a blobbernaut is much more fragile
    B.maxIntegrity = 200 * 0.25;
    B.objIntegrity = Math.min(B.objIntegrity, B.maxIntegrity);
    B.updateIcon();
    B.visibleMessage(`<span class='warning'><b>The blobbernaut ${pick(["rips", "tears", "shreds"])} its way out of the factory blob!</b></span>`);
    B.playSound("sound/effects/splat.ogg", 50, true);
    const blobber = world.spawn<Blobbernaut>("/mob/living/simple_animal/hostile/blob/blobbernaut", B.getTurf());
    blobber.flick("blobbernaut_produce");
    B.naut = blobber;
    blobber.factory = B;
    blobber.overmind = this;
    blobber.updateIcons();
    blobber.adjustHealth(blobber.maxHealth * 0.5);
    this.blobMobs.add(blobber);
    const C = pick(candidates);
    C.setMob(blobber);
    blobber.client?.sendSound({ file: "sound/effects/blobattack.ogg", volume: 100 });
    blobber.client?.sendSound({ file: "sound/effects/attackblob.ogg", volume: 100 });
    const s = this.blobstrain;
    blobber.toChat("<b>You are a blobbernaut!</b>");
    blobber.toChat("You are powerful, hard to kill, and slowly regenerate near nodes and cores, <span class='cultlarge'>but will slowly die if not near the blob</span> or if the factory that made you is killed.");
    blobber.toChat("You can communicate with other blobbernauts and overminds via <b>:b</b>");
    blobber.toChat(`Your overmind's blob reagent is: <b><font color="${s.color}">${e(s.name)}</b></font>!`);
    blobber.toChat(`The <b><font color="${s.color}">${e(s.name)}</b></font> reagent ${e(s.shortdesc ?? s.description)}`);
  }

  /** Relocate Core: swap the core with the node under the camera */
  relocateCore() {
    const T = this.getTurf();
    const B = T?.contents.find((c) => c instanceof BlobNode) as BlobNode | undefined;
    if (!T || !B) {
      this.toChat("<span class='warning'>You must be on a blob node!</span>");
      return;
    }
    if (!this.blobCore) {
      this.toChat("<span class='userdanger'>You have no core and are about to die! May you rest in peace.</span>");
      return;
    }
    const A = T.area as { blobAllowed?: boolean } | undefined;
    if (T.isType("/turf/open/space") || A?.blobAllowed === false) {
      this.toChat("<span class='warning'>You cannot relocate your core here!</span>");
      return;
    }
    if (!this.canBuy(80)) return;
    const oldTurf = this.blobCore.getTurf()!;
    const olddir = this.blobCore.dir;
    this.blobCore.forceMove(T);
    this.blobCore.dir = B.dir;
    B.forceMove(oldTurf);
    B.dir = olddir;
  }

  /** remove_blob(): refund a blob's point_return */
  removeBlob(T: Turf | null) {
    const B = T?.contents.find((c) => c instanceof BlobStructure) as BlobStructure | undefined;
    if (!B) {
      this.toChat("<span class='warning'>There is no blob there!</span>");
      return;
    }
    if (B.pointReturn < 0) {
      this.toChat("<span class='warning'>Unable to remove this blob.</span>");
      return;
    }
    if (this.maxBlobPoints < B.pointReturn + this.blobPoints) {
      this.toChat("<span class='warning'>You have too many resources to remove this blob!</span>");
      return;
    }
    if (B.pointReturn) {
      this.addPoints(B.pointReturn);
      this.toChat(`<span class='notice'>Gained ${B.pointReturn} resources from removing ${e(B.name)}.</span>`);
    }
    B.qdel();
  }

  /**
   * expand_blob(): spread onto a tile next to the blob, or attack what's there. Attacking living things refunds part
   * of the cost; a failed attempt refunds all of it
   */
  expandBlob(T: Turf) {
    if (world.time < this.lastAttack) return;
    const possibleblobs: BlobStructure[] = [];
    for (const AB of world.inRange(T, 1)) if (AB instanceof BlobStructure) possibleblobs.push(AB);
    if (!possibleblobs.length) {
      this.toChat("<span class='warning'>There is no blob adjacent to the target tile!</span>");
      return;
    }
    if (!this.canBuy(BLOB_SPREAD_COST)) return;
    let attacksuccess = false;
    for (const L of [...T.contents]) {
      if (!(L instanceof Living)) continue;
      // No friendly or dead fire
      if (factionOf(L).includes(ROLE_BLOB)) continue;
      if (L.stat !== Stat.Dead) attacksuccess = true;
      this.blobstrain.attackLiving(L, possibleblobs);
    }
    const B = T.contents.find((c) => c instanceof BlobStructure) as BlobStructure | undefined;
    if (B) {
      // Attacking a tile that has a blob on it only refunds the attack
      if (attacksuccess) {
        B.blobAttackAnimation(T, this);
        this.addPoints(BLOB_ATTACK_REFUND);
      } else {
        this.toChat("<span class='warning'>There is a blob there!</span>");
        this.addPoints(BLOB_SPREAD_COST);
      }
    } else {
      const cardinalblobs: BlobStructure[] = [];
      const diagonalblobs: BlobStructure[] = [];
      for (const IB of possibleblobs) {
        const bt = IB.getTurf()!;
        const dx = Math.sign(T.x - bt.x);
        const dy = Math.sign(T.y - bt.y);
        if ((dx === 0) !== (dy === 0)) cardinalblobs.push(IB);
        else diagonalblobs.push(IB);
      }
      if (cardinalblobs.length) {
        const OB = pick(cardinalblobs);
        // Assume it attacked something, possibly a structure
        if (!OB.expand(T, this)) this.addPoints(BLOB_ATTACK_REFUND);
      } else if (diagonalblobs.length) {
        const OB = pick(diagonalblobs);
        if (attacksuccess) {
          OB.blobAttackAnimation(T, this);
          OB.playSound("sound/effects/splat.ogg", 50, true);
          this.addPoints(BLOB_ATTACK_REFUND);
        } else this.addPoints(BLOB_SPREAD_COST);
      } else this.addPoints(BLOB_SPREAD_COST);
    }
    this.lastAttack = world.time + (attacksuccess ? CLICK_CD_MELEE : CLICK_CD_RAPID);
  }

  /** rally_spores(): every spore within 35 tiles heads for the 3x3 around T */
  rallySpores(T: Turf) {
    this.toChat("You rally your spores.");
    const surrounding = [...world.turfsInRange(T, 1)];
    if (!surrounding.length) return;
    for (const BS of this.blobMobs) {
      if (!(BS instanceof BlobSpore) || !BS.loc?.isTurf()) continue;
      if (Math.max(Math.abs(BS.x - T.x), Math.abs(BS.y - T.y)) > 35 || BS.z !== T.z) continue;
      BS.loseTarget();
      BS.goto(pick(surrounding), BS.moveToDelay, 0);
    }
  }

  /** Blob Broadcast: speak through every conscious spore and blobbernaut */
  async blobBroadcast() {
    const speakText = await prompts.text(this, "Blob Broadcast", "What would you like to say with your minions?", 1024);
    if (!speakText) return;
    this.toChat(`You broadcast with your minions, <B>${e(speakText)}</B>`);
    for (const BM of this.blobMobs) if (BM.stat === Stat.Conscious) BM.say(speakText);
  }

  /** Reactive Strain Adaptation: free once in a while, otherwise 40 resources */
  async strainReroll() {
    if (this.rerolling) return;
    if (!this.freeStrainRerolls && !this.canBuy(40)) return;
    this.rerolling = true;
    await this.rerollStrain();
    this.rerolling = false;
    if (this.freeStrainRerolls) this.freeStrainRerolls--;
    this.lastRerollTime = world.time;
  }

  /** reroll_strain(): pick one of four random strains */
  async rerollStrain() {
    const choices = new Map<string, string>();
    const valid = validBlobstrains();
    while (choices.size < Math.min(4, valid.length)) {
      const bs = pick(valid);
      choices.set(strainName(bs), bs);
    }
    const choice = await prompts.choose(this, "Please choose a new strain", [...choices.keys()]);
    if (choice && choices.get(choice) && !this.destroyed) this.setStrain(choices.get(choice)!);
  }

  /** *Blob Help* */
  blobHelp() {
    const s = this.blobstrain;
    const lines = [
      "<b>As the overmind, you can control the blob!</b>",
      `Your blob reagent is: <b><font color="${s.color}">${e(s.name)}</b></font>!`,
      `The <b><font color="${s.color}">${e(s.name)}</b></font> reagent ${e(s.description)}`,
    ];
    if (s.effectdesc) lines.push(`The <b><font color="${s.color}">${e(s.name)}</b></font> reagent ${e(s.effectdesc)}`);
    lines.push(
      "<b>You can expand, which will attack people, damage objects, or place a Normal Blob if the tile is clear.</b>",
      "<i>Normal Blobs</i> will expand your reach and can be upgraded into special blobs that perform certain functions.",
      "<b>You can upgrade normal blobs into the following types of blob:</b>",
      "<i>Shield Blobs</i> are strong and expensive blobs which take more damage. In additon, they are fireproof and can block air, use these to protect yourself from station fires. Upgrading them again will result in a reflective blob, capable of reflecting most projectiles at the cost of the strong blob's extra health.",
      "<i>Resource Blobs</i> are blobs which produce more resources for you, build as many of these as possible to consume the station. This type of blob must be placed near node blobs or your core to work.",
      "<i>Factory Blobs</i> are blobs that spawn blob spores which will attack nearby enemies. This type of blob must be placed near node blobs or your core to work.",
      "<i>Blobbernauts</i> can be produced from factories for a cost, and are hard to kill, powerful, and moderately smart. The factory used to create one will become fragile and briefly unable to produce spores.",
      "<i>Node Blobs</i> are blobs which grow, like the core. Like the core it can activate resource and factory blobs.",
      "<b>In addition to the buttons on your HUD, there are a few click shortcuts to speed up expansion and defense.</b>",
      "<b>Shortcuts:</b> Click = Expand Blob <b>|</b> Middle Mouse Click = Rally Spores <b>|</b> Ctrl Click = Create Shield Blob <b>|</b> Alt Click = Remove Blob",
      "Attempting to talk will send a message to all other overminds, allowing you to coordinate with them.",
    );
    for (const l of lines) this.toChat(l);
    if (!this.placed && this.autoplaceMaxTime <= world.time) {
      this.toChat(`<span class='big'><font color="#EE4000">You will automatically place your blob core in ${displayTimeText(this.autoplaceMaxTime - world.time)}.</font></span>`);
      this.toChat(`<span class='big'><font color="#EE4000">You ${this.manualplaceMinTime ? "will be able to" : "can"} manually place your blob core by pressing the Place Blob Core button in the bottom right corner of the screen.</font></span>`);
    }
  }

  // ---------------------------------------------------------------- _onclick/overmind.dm

  /** ClickOn(): the modified clicks, otherwise expand */
  override clickOn(A: Atom, params: ClickParams) {
    if (params.button === "middle") return this.middleClickOn(A);
    if (params.shift) return this.shiftClickOn(A);
    if (params.alt) return this.altClickOn(A);
    if (params.ctrl) return this.ctrlClickOn(A);
    const T = A.getTurf();
    if (T) this.expandBlob(T);
  }
  /** MiddleClickOn(): rally the spores */
  override middleClickOn(A: Atom) {
    const T = A.getTurf();
    if (T) this.rallySpores(T);
  }
  /** CtrlClickOn(): a shield */
  override ctrlClickOn(A: Atom) {
    const T = A.getTurf();
    if (T) this.createShield(T);
  }
  /** AltClickOn(): remove a blob */
  override altClickOn(A: Atom) {
    const T = A.getTurf();
    if (T) this.removeBlob(T);
  }


  // ---------------------------------------------------------------- _onclick/hud/blob_overmind.dm

  override hudData(): HudPacket {
    const screenObjs: ScreenObj[] = [
      // blobpwrdisplay and healths/blob
      { id: "blobpwr", icon: "icons/mob/screen_gen", state: "block", loc: "EAST-1:28,CENTER-1:15", name: "blob power", text: String(Math.floor(this.blobPoints)), textColor: "#82ed00" },
      { id: "blobhealth", icon: "icons/mob/screen_gen", state: "block", loc: "EAST-1:28,CENTER:17", name: "blob health", text: this.blobCore ? String(Math.floor(this.blobCore.objIntegrity)) : "", textColor: "#e36600" },
      { id: "blob_help", icon: "icons/mob/blob", state: "ui_help", loc: "WEST:6,NORTH:-3", name: "Blob Help", desc: "Help on playing blob!", clickable: true },
      { id: "blob_tonode", icon: "icons/mob/blob", state: "ui_tonode", loc: "WEST:6,SOUTH:5", name: "Jump to Node", desc: "Moves your camera to a selected blob node.", clickable: true },
      this.placed
        ? { id: "blob_tocore", icon: "icons/mob/blob", state: "ui_tocore", loc: "EAST-1:28,SOUTH:5", name: "Jump to Core", desc: "Moves your camera to your blob core.", clickable: true }
        : { id: "blob_tocore", icon: "icons/mob/blob", state: "ui_tocore", loc: "EAST-1:28,SOUTH:5", name: "Place Blob Core", desc: "Attempt to place your blob core at this location.", clickable: true },
      { id: "blob_blobbernaut", icon: "icons/mob/blob", state: "ui_blobbernaut", loc: "CENTER-3:14,SOUTH:5", name: "Produce Blobbernaut (40)", desc: "Produces a strong, smart blobbernaut from a factory blob for 40 resources.<br>The factory blob used will become fragile and unable to produce spores.", clickable: true },
      { id: "blob_resource", icon: "icons/mob/blob", state: "ui_resource", loc: "CENTER-2:14,SOUTH:5", name: "Produce Resource Blob (40)", desc: "Produces a resource blob for 40 resources.<br>Resource blobs will give you resources every few seconds.", clickable: true },
      { id: "blob_node", icon: "icons/mob/blob", state: "ui_node", loc: "CENTER-1:16,SOUTH:5", name: "Produce Node Blob (50)", desc: "Produces a node blob for 50 resources.<br>Node blobs will expand and activate nearby resource and factory blobs.", clickable: true },
      { id: "blob_factory", icon: "icons/mob/blob", state: "ui_factory", loc: "CENTER:16,SOUTH:5", name: "Produce Factory Blob (60)", desc: "Produces a factory blob for 60 resources.<br>Factory blobs will produce spores every few seconds.", clickable: true },
      this.freeStrainRerolls
        ? { id: "blob_readapt", icon: "icons/mob/blob", state: "ui_chemswap", loc: "CENTER+1:18,SOUTH:5", name: "Readapt Strain (FREE)", desc: "Randomly rerolls your strain for free.", clickable: true }
        : { id: "blob_readapt", icon: "icons/mob/blob", state: "ui_chemswap", loc: "CENTER+1:18,SOUTH:5", name: "Readapt Strain (40)", desc: "Allows you to choose a new strain from 4 random choices for 40 resources.", clickable: true },
      { id: "blob_relocate", icon: "icons/mob/blob", state: "ui_swap", loc: "CENTER+2:20,SOUTH:5", name: "Relocate Core (80)", desc: "Swaps a node and your core for 80 resources.", clickable: true },
    ];
    return { kind: "blob", screenObjs, actions: this.actionButtons() };
  }

  override useAction(id: string) {
    switch (id) {
      case "blob_help":
        return this.blobHelp();
      case "blob_tonode":
        return void this.jumpToNode();
      case "blob_tocore":
        if (!this.placed) this.placeBlobCore(0);
        return this.transportCore();
      case "blob_blobbernaut":
        return void this.createBlobbernaut();
      case "blob_resource":
        return this.createResource();
      case "blob_node":
        return this.createNode();
      case "blob_factory":
        return this.createFactory();
      case "blob_readapt":
        return void this.strainReroll();
      case "blob_relocate":
        return this.relocateCore();
    }
    super.useAction(id);
  }
}

// ---------------------------------------------------------------- verbs (category "Blob")

const isOvermind = (p: Player) => p.mob instanceof Overmind;
const asO = (p: Player) => p.mob as Overmind;
addVerb({ name: "blob_transport_core", label: "Jump to Core", category: "Blob", available: isOvermind, run: (p) => asO(p).transportCore() });
addVerb({ name: "blob_jump_to_node", label: "Jump to Node", category: "Blob", available: isOvermind, run: (p) => asO(p).jumpToNode() });
addVerb({ name: "blob_toggle_node_req", label: "Toggle Node Requirement", category: "Blob", available: isOvermind, run: (p) => asO(p).toggleNodeReq() });
addVerb({ name: "blob_create_shield", label: "Create/Upgrade Shield Blob (15)", category: "Blob", available: isOvermind, run: (p) => asO(p).createShield() });
addVerb({ name: "blob_create_resource", label: "Create Resource Blob (40)", category: "Blob", available: isOvermind, run: (p) => asO(p).createResource() });
addVerb({ name: "blob_create_node", label: "Create Node Blob (50)", category: "Blob", available: isOvermind, run: (p) => asO(p).createNode() });
addVerb({ name: "blob_create_factory", label: "Create Factory Blob (60)", category: "Blob", available: isOvermind, run: (p) => asO(p).createFactory() });
addVerb({ name: "blob_create_blobbernaut", label: "Create Blobbernaut (40)", category: "Blob", available: isOvermind, run: (p) => asO(p).createBlobbernaut() });
addVerb({ name: "blob_relocate_core", label: "Relocate Core (80)", category: "Blob", available: isOvermind, run: (p) => asO(p).relocateCore() });
addVerb({ name: "blob_revert", label: "Remove Blob", category: "Blob", available: isOvermind, run: (p) => asO(p).removeBlob(asO(p).getTurf()) });
addVerb({ name: "blob_expand", label: `Expand/Attack Blob (${BLOB_SPREAD_COST})`, category: "Blob", available: isOvermind, run: (p) => { const T = asO(p).getTurf(); if (T) asO(p).expandBlob(T); } });
addVerb({ name: "blob_rally_spores", label: "Rally Spores", category: "Blob", available: isOvermind, run: (p) => { const T = asO(p).getTurf(); if (T) asO(p).rallySpores(T); } });
addVerb({ name: "blob_broadcast", label: "Blob Broadcast", category: "Blob", available: isOvermind, run: (p) => asO(p).blobBroadcast() });
addVerb({ name: "blob_strain_reroll", label: "Reactive Strain Adaptation (40)", category: "Blob", available: isOvermind, run: (p) => asO(p).strainReroll() });
addVerb({ name: "blob_help", label: "*Blob Help*", category: "Blob", available: isOvermind, run: (p) => asO(p).blobHelp() });

// ---------------------------------------------------------------- the antagonist (blob.dm)

/** /datum/objective/blob_takeover */
export class BlobTakeoverObjective extends Objective {
  override explanationText = "Reach critical mass!";
  override checkCompletion(): boolean {
    return this.completed;
  }
}

/** /datum/antagonist/blob */
export class BlobAntag extends AntagDatum {
  override type = "/datum/antagonist/blob";
  override name = "Blob";

  /** The listing adds how close the blob is to critical mass */
  override antagListingStatus(): string {
    const B = this.owner?.current;
    return super.antagListingStatus() + (B instanceof Overmind ? `(Progress: ${B.blobsLegit.size}/${B.blobwincount})` : "");
  }
  /** The overmind this antagonist plays, once it is one */
  overmind: Overmind | null = null;
  startingPointsHumanBlob = 60;
  pointRateHumanBlob = 2;
  constructor(overmind: Overmind | null = null) {
    super();
    this.overmind = overmind;
    this.objectives.push(new BlobTakeoverObjective(this.owner));
  }
  override onGain() {
    // Non-overminds get the Pop action
    if (this.body && !this.overmind) {
      this.body.addAction({ id: "blobpop", name: "Pop", icon: "icons/mob/blob", state: "blob", use: () => this.pop() });
      this.body.toChat("<span class='userdanger'>You feel bloated.</span>");
    }
    super.onGain();
  }
  /** /datum/action/innate/blobpop: burst out of the body as an overmind, core and all */
  pop() {
    const oldBody = this.body;
    const t = oldBody?.getTurf();
    if (!oldBody || !t) return;
    oldBody.removeAction("blobpop");
    const B = world.spawn<Overmind>("/mob/camera/blob", t, { startingPoints: this.startingPointsHumanBlob });
    this.overmind = B;
    transferMind(oldBody, B);
    oldBody.gib();
    B.placeBlobCore(this.pointRateHumanBlob, true);
  }
  override roundendReport(): string {
    const who = `<b>${e(this.overmind?.realName ?? this.body?.realName ?? "?")}</b> (${e(this.userkey ?? "?")})`;
    const won = this.objectives.every((o) => o.checkCompletion());
    let out = `${who} was a Blob.<br><b>Objective #1</b>: Reach critical mass! ${won ? "<span class='good' style='color:#3a3'>Success!</span>" : "<span class='bad' style='color:#d33'>Fail.</span>"}`;
    // The largest it grew, for blobs that lost
    if (this.overmind && !this.overmind.victoryInProgress) out += `<br><b>${e(this.userkey ?? "?")}</b> took over ${this.overmind.maxCount} tiles at the height of its growth.`;
    return out;
  }
}

export function blobAntagOf(o: Overmind): BlobAntag | null {
  return o.mind?.hasAntagDatum(BlobAntag) ?? null;
}

/** mob/become_overmind(): put a player in a new overmind here */
export function becomeOvermind(p: Player, t: Turf, startingPoints = 60): Overmind {
  const old = p.mob;
  const B = world.spawn<Overmind>("/mob/camera/blob", t, { startingPoints });
  p.setMob(B);
  // mind_initialize(): every overmind has the blob antagonist datum
  mindOf(B).addAntagDatum(new BlobAntag(B));
  if (old && old !== B) old.qdel();
  return B;
}

/** The round event (modules/events/blob.dm) spawns an overmind from a ghost */
export function blobEventSpawn(p: Player): Overmind | null {
  const starts = landmarks("/obj/effect/landmark/blobstart");
  if (!starts.length) return null;
  const t = pick(starts).getTurf();
  if (!t) return null;
  const BC = becomeOvermind(p, t);
  messageAdminsHtml(`${e(p.userkey)} has been made into a blob overmind by an event.`);
  log(LogCategory.Game, `${p.userkey} was spawned as a blob overmind by an event.`);
  return BC;
}

registerType("/mob/camera/blob", Overmind);
registerAntag(BlobAntag);
