// admin/topic.dm: /datum/admins/Topic(), the links in the admin panels and chat. Each action checks its own rights and
// what it was handed, as written. Links reach it through the "holder" UI with the href's params.
import { escapeHtml as e } from "../engine/atom";
import { Mob, Stat } from "../engine/mob";
import { Movable } from "../engine/movable";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { S2C } from "@vmstation/shared";
import { kickDiscordAccount } from "../net/room";
import { registerUI } from "../game/ui";
import { runVerb } from "../game/verbs";
import { prompts } from "../game/input";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { areaCoord, investigateLog, InvestigateSubject, keyName } from "../game/investigate";
import { adminFullMontyNoname, adminVerboseJmp } from "../game/admin_links";
import { Item } from "../engine/item";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { SSticker } from "../game/ticker";
import { pick } from "../game/util";
import { Human, Carbon } from "../game/mobs/human";
import { Living } from "../game/mobs/living";
import { Observer, ghostize } from "../game/mobs/observer";
import { aiize, corgize } from "../game/mobs/transform";
import { monkeyize, humanize } from "../game/genetics/mutations";
import { checkIfGreaterRightsThan, R_ADMIN, R_FUN, R_SPAWN } from "./rights";
import { db } from "../database/db";
import { Mute } from "../game/speech";
import { mindInitialize } from "../game/mind";
import { equipOutfit } from "../game/jobs";
import { openLanguageMenu } from "../game/languages";
import { individualLoggingPanel } from "../game/individual_log";
import { changeMobType } from "../game/mobs/transform";
import { showTraitorPanel } from "./traitor_panel";
import { viewRuntime } from "./runtimes";
import { browseMessages } from "./messages";
import { adminPM } from "./ahelp";
import { cmdAdminModAntagRep, cmdAdminMute, showExpPanel } from "./random_verbs";
import { locate } from "./view_variables";
import { panelFollow } from "./web_panel";

const usrName = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
const adminLog = (text: string) => log(LogCategory.Admin, text);
const ask = (p: Player, question: string, title: string, buttons = ["Yes", "No"]) => (p.mob ? prompts.alert(p.mob, question, title, buttons) : Promise.resolve(null));

/** locate(href_list[key]): a ref, or an atom's id */
function located(v: unknown): object | null {
  if (v === undefined || v === null) return null;
  return locate(v) ?? (Number.isFinite(Number(v)) ? world.get(Number(v)) ?? null : null);
}

/** client/admin_ghost(): out of the body as an admin ghost, or back into it */
export function adminGhost(p: Player): boolean {
  // The web admin panel has no body to leave
  if (!p.isAdmin() || !p.mob || p.inPanel) return false;
  if (p.mob instanceof Observer) {
    const ghost = p.mob;
    // won't do anything if there is no body
    if (!ghost.mind || !ghost.mind.current) return false;
    if (!ghost.canReenter) {
      adminLog(`${usrName(p)} re-entered corpse`);
      messageAdmins(`${usrName(p)} re-entered corpse`);
    }
    // force re-entering even when otherwise not possible
    ghost.canReenter = true;
    ghost.reenterCorpse();
    SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Admin Reenter");
  } else if (p.mob.isType("/mob/dead/new_player") || p.inLobby) {
    p.toChat("<font color='red'>Error: Aghost: Can't admin-ghost whilst in the lobby. Join or Observe first.</font>");
    return false;
  } else {
    adminLog(`${usrName(p)} admin ghosted.`);
    messageAdmins(`${usrName(p)} admin ghosted.`);
    const body = p.mob;
    const g = ghostize(body, true) as Observer | null;
    if (g) g.adminGhost = true;
    // Haaaaaaaack. But the people have spoken. If it breaks; blame adminbus
    if (body && !body.userkey) body.userkey = `@${p.key}`;
    SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Admin Ghost");
  }
  return true;
}

/** The landmarks' GLOB lists: prisonwarp, tdome1, tdome2, tdomeadmin, tdomeobserve */
function landmarkTurfs(type: string) {
  const out = [];
  for (const a of world.atoms.values()) {
    if (a.destroyed || !a.isType(type)) continue;
    const T = a.getTurf();
    if (T) out.push(T);
  }
  return out;
}

const THUNDERDOME: Record<string, { landmark: string; label: string; dropItems: boolean }> = {
  tdome1: { landmark: "/obj/effect/landmark/thunderdome/one", label: "(Team 1)", dropItems: true },
  tdome2: { landmark: "/obj/effect/landmark/thunderdome/two", label: "(Team 2)", dropItems: true },
  tdomeadmin: { landmark: "/obj/effect/landmark/thunderdome/admin", label: "(Admin.)", dropItems: false },
  tdomeobserve: { landmark: "/obj/effect/landmark/thunderdome/observe", label: "(Observer.)", dropItems: true },
};

/** Actions of Topic() handled elsewhere, each module adding its own */
export const holderTopicHandlers: ((p: Player, href: Record<string, unknown>) => boolean | Promise<boolean>)[] = [];

/** /datum/admins/Topic() */
export async function holderTopic(p: Player, href: Record<string, unknown>): Promise<void> {
  if (!p.isAdmin()) {
    messageAdmins(`${usrName(p)} has attempted to override the admin panel!`);
    adminLog(`${usrName(p)} tried to use the admin panel without authorization.`);
    return;
  }
  const has = (k: string) => href[k] !== undefined && href[k] !== null && href[k] !== "";
  const transform = async (key: string, check: (M: unknown) => boolean, typeText: string, verb: string, run: (M: Mob) => unknown) => {
    if (!p.checkRights(R_SPAWN)) return;
    const M = located(href[key]);
    if (!check(M)) return p.toChat(`This can only be used on instances of type ${typeText}.`);
    adminLog(`${usrName(p)} attempting to ${verb} ${keyName(M as Mob)}.`);
    messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} attempting to ${verb} ${e(keyName(M as Mob))}.</span>`);
    run(M as Mob);
  };
  if (has("monkeyone")) return transform("monkeyone", (M) => M instanceof Human, "/mob/living/carbon/human", "monkeyize", (M) => monkeyize(M as Human));
  if (has("humanone")) return transform("humanone", (M) => M instanceof Carbon && M.isType("/mob/living/carbon/monkey"), "/mob/living/carbon/monkey", "humanize", (M) => humanize(M as Carbon));
  if (has("corgione")) return transform("corgione", (M) => M instanceof Human, "/mob/living/carbon/human", "corgize", (M) => corgize(M as Human));
  if (has("forcespeech")) {
    if (!p.checkRights(R_FUN) || !p.mob) return;
    const M = located(href.forcespeech);
    if (!(M instanceof Mob)) p.toChat("this can only be used on instances of type /mob.");
    const target = M as Mob;
    // Don't need to sanitize, since it does that in say(), we also trust our admins.
    let speech = await prompts.text(p.mob, "Force speech", `What will ${keyName(target)} say?`, 1024, "");
    if (!speech) return;
    target.say(speech);
    // Nah, we don't trust them
    speech = e(speech);
    adminLog(`${usrName(p)} forced ${keyName(target)} to say: ${speech}`);
    messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} forced ${e(keyName(target))} to say: ${speech}</span>`);
    return;
  }
  if (has("sendtoprison")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.sendtoprison);
    if (!(M instanceof Mob)) return p.toChat("This can only be used on instances of type /mob.");
    if (M.isType("/mob/living/silicon/ai")) return p.toChat("This cannot be used on instances of type /mob/living/silicon/ai.");
    if ((await ask(p, `Send ${keyName(M)} to Prison?`, "Message")) !== "Yes") return;
    M.forceMove(pick(landmarkTurfs("/obj/effect/landmark/prisonwarp")));
    M.toChat("<span class='adminnotice'>You have been sent to Prison!</span>");
    adminLog(`${usrName(p)} has sent ${keyName(M)} to Prison!`);
    messageAdminsHtml(`${e(usrName(p))} has sent ${e(keyName(M))} to Prison!`);
    return;
  }
  if (has("sendbacktolobby")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.sendbacktolobby);
    if (!(M instanceof Observer)) return p.toChat("<span class='notice'>You can only send ghost players back to the Lobby.</span>");
    if (!M.client) return p.toChat(`<span class='warning'>${e(M.name)} doesn't seem to have an active client.</span>`);
    if ((await ask(p, `Send ${keyName(M)} back to Lobby?`, "Message")) !== "Yes") return;
    adminLog(`${usrName(p)} has sent ${keyName(M)} back to the Lobby.`);
    messageAdminsHtml(`${e(usrName(p))} has sent ${e(keyName(M))} back to the Lobby.`);
    // new /mob/dead/new_player with their userkey
    const C = M.client;
    C.setMob(null);
    C.inLobby = true;
    C.send(S2C.lobby, SSticker.lobbyPacket(C));
    M.qdel();
    return;
  }
  for (const [key, dome] of Object.entries(THUNDERDOME)) {
    if (!has(key)) continue;
    if (!p.checkRights(R_FUN)) return;
    if ((await ask(p, "Confirm?", "Message")) !== "Yes") return;
    const M = located(href[key]);
    if (!(M instanceof Living)) return p.toChat("This can only be used on instances of type /mob/living.");
    if (M.isType("/mob/living/silicon/ai")) return p.toChat("This cannot be used on instances of type /mob/living/silicon/ai.");
    const L = M;
    if (dome.dropItems) for (const I of L.contents.filter((c): c is Item => c instanceof Item)) L.dropItemToGround(I);
    if (key === "tdomeobserve" && L instanceof Human) {
      // equip_to_slot_or_del()
      for (const [path, slot] of [["/obj/item/clothing/under/suit/black", "w_uniform"], ["/obj/item/clothing/shoes/sneakers/black", "shoes"]] as const) {
        const I = world.spawn<Item>(path, L);
        if (!L.equipToSlot(I, slot)) I.qdel();
      }
    }
    L.unconscious(100);
    await new Promise((r) => setTimeout(r, 500));
    L.forceMove(pick(landmarkTurfs(dome.landmark)));
    L.addTimer(() => L.toChat("<span class='adminnotice'>You have been sent to the Thunderdome.</span>"), 50);
    adminLog(`${usrName(p)} has sent ${keyName(L)} to the thunderdome. ${dome.label}`);
    messageAdminsHtml(`${e(usrName(p))} has sent ${e(keyName(L))} to the thunderdome. ${e(dome.label)}`);
    return;
  }
  if (has("revive")) {
    if (!p.checkRights(R_ADMIN)) return;
    const L = located(href.revive);
    if (!(L instanceof Living)) return p.toChat("This can only be used on instances of type /mob/living.");
    L.revive(true, true);
    messageAdminsHtml(`<span class='danger'>Admin ${e(usrName(p))} healed / revived ${e(keyName(L))}!</span>`);
    adminLog(`${usrName(p)} healed / Revived ${keyName(L)}.`);
    return;
  }
  if (has("retrieveboh")) {
    const { BohTear } = await import("../game/power/singularity");
    const tear = located(href.retrieveboh);
    if (!(tear instanceof BohTear)) return p.toChat("Either items were already retrieved or 10 minutes have passed and they were deleted.");
    const confirm = await prompts.alert(p, "This will teleport all items consumed to the BoH tear back to the BoH tear original location, and delete the BoH if it still exists. Are you sure?", "Confirm Damage Control", ["Yes", "No"]);
    if (confirm !== "Yes" || tear.destroyed) return;
    const T = tear.oldLoc?.getTurf();
    messageAdminsHtml(`The items consumed by the BoH tear at ${adminVerboseJmp(T)} were retrieved by ${e(usrName(p))}.`);
    investigateLog(tear, `Items consumed at ${areaCoord(T)} retrieved by ${usrName(p)}.`, InvestigateSubject.Singulo);
    tear.retrieveConsumedItems();
    return;
  }
  if (has("makeai")) {
    if (!p.checkRights(R_SPAWN)) return;
    const H = located(href.makeai);
    if (!(H instanceof Human)) return p.toChat("This can only be used on instances of type /mob/living/carbon/human.");
    messageAdminsHtml(`<span class='danger'>Admin ${e(usrName(p))} AIized ${e(keyName(H))}!</span>`);
    adminLog(`${usrName(p)} AIized ${keyName(H)}.`);
    aiize(H, true, H.client);
    return;
  }
  for (const [key, verb] of [["makealien", "cmd_admin_alienize"], ["makeslime", "cmd_admin_slimeize"], ["makeblob", "cmd_admin_blobize"], ["makerobot", "cmd_admin_robotize"]] as const) {
    if (!has(key)) continue;
    if (!p.checkRights(R_SPAWN)) return;
    const H = located(href[key]);
    if (!(H instanceof Human)) return p.toChat("This can only be used on instances of type /mob/living/carbon/human.");
    return runVerb(p, verb, { id: H.id });
  }
  if (has("makeanimal")) {
    if (!p.checkRights(R_SPAWN)) return;
    const M = located(href.makeanimal);
    if (M instanceof Mob && M.isType("/mob/dead/new_player")) return p.toChat("This cannot be used on instances of type /mob/dead/new_player.");
    if (M instanceof Mob) runVerb(p, "cmd_admin_animalize", { id: M.id });
    return;
  }
  if (has("adminplayeropts")) {
    const M = located(href.adminplayeropts);
    if (M instanceof Mob) {
      const { showPlayerPanel } = await import("./player_panel");
      showPlayerPanel(p, M);
    }
    return;
  }
  if (has("adminplayerobservefollow")) {
    if (!(p.mob instanceof Observer) && !p.checkRights(R_ADMIN)) return;
    const AM = located(href.adminplayerobservefollow);
    if (panelFollow(p, AM instanceof Movable ? AM : null)) return;
    let canGhost = true;
    if (!(p.mob instanceof Observer)) canGhost = adminGhost(p);
    if (!canGhost || !(p.mob instanceof Observer) || !(AM instanceof Movable)) return;
    p.mob.orbit(AM);
    return;
  }
  if (has("admingetmovable")) {
    if (!p.checkRights(R_ADMIN)) return;
    const AM = located(href.admingetmovable);
    if (!(AM instanceof Movable) || AM.destroyed || !p.mob) return;
    const T = p.mob.getTurf();
    if (T) AM.forceMove(T);
    return;
  }
  if (has("adminplayerobservecoodjump")) {
    if (!(p.mob instanceof Observer) && !p.checkRights(R_ADMIN)) return;
    const x = Number(href.X);
    const y = Number(href.Y);
    const z = Number(href.Z);
    if (!(p.mob instanceof Observer)) adminGhost(p);
    await new Promise((r) => setTimeout(r, 200));
    runVerb(p, "admin_jumptocoord", { x, y, z });
    return;
  }
  if (has("adminchecklaws")) {
    if (!p.checkRights(R_ADMIN)) return;
    const { outputAiLaws } = await import("./admin_verbs");
    outputAiLaws(p);
    return;
  }
  if (has("adminmoreinfo")) {
    const M = located(href.adminmoreinfo);
    if (!(M instanceof Mob) || M.destroyed) return p.toChat("This can only be used on instances of type /mob.");
    adminMoreInfo(p, M);
    return;
  }
  if (has("boot2")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.boot2);
    if (!(M instanceof Mob)) return;
    if (!checkIfGreaterRightsThan(p, M.client)) return p.toChat("<span class='danger'>Error: They have more rights than you do.</span>");
    if ((await ask(p, `Kick ${keyName(M)}?`, "Confirm")) !== "Yes") return;
    if (M.destroyed) return p.toChat(`<span class='danger'>Error: ${e(M.name)} no longer exists!</span>`);
    const C = M.client;
    if (!C) return p.toChat(`<span class='danger'>Error: ${e(M.name)} no longer has a client!</span>`);
    M.toChat(`<span class='danger'>You have been kicked from the server by ${p.fakekey ? "an Administrator" : e(p.key)}.</span>`);
    adminLog(`${usrName(p)} kicked ${keyName(M)}.`);
    messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} kicked ${e(keyName(M))}.</span>`);
    kickDiscordAccount(C.discordId, "kicked by an admin");
    return;
  }
  if (has("mute")) {
    if (!p.checkRights(R_ADMIN)) return;
    cmdAdminMute(p, String(href.mute), Number(href.mute_type) as Mute);
    return;
  }
  if (has("simplemake")) {
    if (!p.checkRights(R_SPAWN) || !p.mob) return;
    const M = located(href.mob);
    if (!(M instanceof Mob)) return p.toChat("This can only be used on instances of type /mob.");
    let delmob = false;
    switch (await prompts.alert(p.mob, "Delete old mob?", "Message", ["Yes", "No", "Cancel"])) {
      case "Cancel":
      case null:
        return;
      case "Yes":
        delmob = true;
        break;
    }
    const kind = String(href.simplemake);
    adminLog(`${usrName(p)} has used rudimentary transformation on ${keyName(M)}. Transforming to ${kind}.; deletemob=${delmob ? 1 : 0}`);
    messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} has used rudimentary transformation on ${e(keyName(M))}. Transforming to ${e(kind)}.; deletemob=${delmob ? 1 : 0}</span>`);
    if (kind === "human") {
      const { robustDressShop } = await import("./debug_verbs");
      const posttransformoutfit = await robustDressShop(p);
      if (!posttransformoutfit) return;
      const newmob = await changeMobType(M, p.mob, "/mob/living/carbon/human", null, null, delmob);
      if (newmob instanceof Human && posttransformoutfit !== "Naked") equipOutfit(newmob, posttransformoutfit.path, { outfitVars: posttransformoutfit.vars });
      return;
    }
    const type = SIMPLEMAKE[kind];
    // "adultslime" and the constructs and shade aren't in the switch, as written
    if (type) await changeMobType(M, p.mob, type, null, null, delmob);
    return;
  }
  if (has("jumpto")) {
    if (!(p.mob instanceof Observer) && !p.checkRights(R_ADMIN)) return;
    const M = located(href.jumpto);
    if (M instanceof Mob) runVerb(p, "admin_jumptomob", { id: M.id });
    return;
  }
  if (has("getmob")) {
    if (!p.checkRights(R_ADMIN)) return;
    if ((await ask(p, "Confirm?", "Message")) !== "Yes") return;
    const M = located(href.getmob);
    if (M instanceof Mob) runVerb(p, "admin_getmob", { id: M.id });
    return;
  }
  for (const [key, verb] of [["sendmob", "admin_sendmob"], ["narrateto", "cmd_admin_direct_narrate"], ["subtlemessage", "cmd_admin_subtle_message"], ["HeadsetMessage", "cmd_admin_headset_message"]] as const) {
    if (!has(key)) continue;
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href[key]);
    if (M instanceof Mob) runVerb(p, verb, { id: M.id });
    return;
  }
  if (has("individuallog")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.individuallog);
    if (!(M instanceof Mob) || M.destroyed) return p.toChat("This can only be used on instances of type /mob.");
    const html = individualLoggingPanel(M, href.log_src === undefined ? undefined : String(href.log_src), href.log_type === undefined ? undefined : Number(href.log_type));
    p.openWindow({ id: `holder:invidual_logging_${M.id}`, kind: "browse", title: `Logs of ${keyName(M)}`, width: 600, height: 480, data: { html } });
    return;
  }
  if (has("languagemenu")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.languagemenu);
    if (!(M instanceof Mob) || M.destroyed) return p.toChat("This can only be used on instances of type /mob.");
    openLanguageMenu(p, M.getLanguageHolder());
    return;
  }
  if (has("traitor")) {
    if (!p.checkRights(R_ADMIN)) return;
    if (!SSticker.hasRoundStarted()) {
      await ask(p, "The game hasn't started yet!", "", ["OK"]);
      return;
    }
    const M = located(href.traitor);
    if (!(M instanceof Mob)) return p.toChat("This can only be used on instances of type /mob and /mind");
    showTraitorPanel(p, M);
    return;
  }
  if (has("borgpanel")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.borgpanel);
    if (!(M instanceof Mob) || !M.isType("/mob/living/silicon/robot")) return p.toChat("This can only be used on cyborgs");
    const { openBorgPanel } = await import("./borgpanel");
    openBorgPanel(p, M);
    return;
  }
  if (has("initmind")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.initmind);
    if (!(M instanceof Mob) || M.mind) return p.toChat("This can only be used on instances on mindless mobs");
    mindInitialize(M);
    return;
  }
  if (has("showrelatedacc")) {
    if (!p.checkRights(R_ADMIN)) return;
    const C = [...world.players].find((x) => x.userkey === href.client);
    if (!C) return;
    const thingToCheck = await db.relatedAccountsIp(C.userkey, C.ip);
    const dat = [`Related accounts by ${String(href.showrelatedacc).toUpperCase()}:`, ...thingToCheck.map((x) => e(x))];
    p.openWindow({ id: `holder:related_${C.userkey}`, kind: "browse", title: "Related accounts", width: 420, height: 300, data: { html: dat.join("<br>") } });
    return;
  }
  if (has("getplaytimewindow")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.getplaytimewindow);
    if (!(M instanceof Mob)) return p.toChat("<span class='danger'>ERROR: Mob not found.</span>");
    await showExpPanel(p, M.client ?? undefined);
    return;
  }
  if (has("modantagrep")) {
    if (!p.checkRights(R_ADMIN)) return;
    const M = located(href.mob);
    if (!(M instanceof Mob)) return;
    await cmdAdminModAntagRep(p, M.client ?? undefined, String(href.modantagrep));
    const { showPlayerPanel } = await import("./player_panel");
    await showPlayerPanel(p, M);
    return;
  }
  if (has("showmessageuserkey")) {
    if (!p.checkRights(R_ADMIN)) return;
    await browseMessages(p, { targetUserkey: String(href.showmessageuserkey), agegate: !href.showall });
    return;
  }
  if (has("priv_msg")) {
    const C = [...world.players].find((x) => x.userkey === href.priv_msg);
    if (!C || !p.mob) return;
    const msg = await prompts.text(p.mob, `Private message to ${C.key}`, "Message:", 2048);
    if (msg) adminPM(p, C, msg);
    return;
  }
  if (has("viewruntime")) {
    viewRuntime(p, href);
    return;
  }
  for (const handler of holderTopicHandlers) if (await handler(p, href)) return;
}

/** simplemake's change_mob_type() targets */
const SIMPLEMAKE: Record<string, string> = {
  observer: "/mob/dead/observer",
  drone: "/mob/living/carbon/alien/humanoid/drone",
  hunter: "/mob/living/carbon/alien/humanoid/hunter",
  queen: "/mob/living/carbon/alien/humanoid/royal/queen",
  praetorian: "/mob/living/carbon/alien/humanoid/royal/praetorian",
  sentinel: "/mob/living/carbon/alien/humanoid/sentinel",
  larva: "/mob/living/carbon/alien/larva",
  slime: "/mob/living/simple_animal/slime",
  monkey: "/mob/living/carbon/monkey",
  robot: "/mob/living/silicon/robot",
  cat: "/mob/living/simple_animal/pet/cat",
  runtime: "/mob/living/simple_animal/pet/cat/Runtime",
  corgi: "/mob/living/simple_animal/pet/dog/corgi",
  ian: "/mob/living/simple_animal/pet/dog/corgi/Ian",
  pug: "/mob/living/simple_animal/pet/dog/pug",
  crab: "/mob/living/simple_animal/crab",
  coffee: "/mob/living/simple_animal/crab/Coffee",
};

/** Topic()'s adminmoreinfo: where they are, their role and antagonist status, their health and gender */
function adminMoreInfo(p: Player, M: Mob) {
  let locationDescription = "";
  let specialRoleDescription: string;
  let healthDescription: string;
  const T = M.getTurf();
  if (T) {
    const where = M.loc === T ? "at coordinates " : `in ${e(String(M.loc?.name ?? ""))} at coordinates `;
    locationDescription = `(${where} ${T.x}, ${T.y}, ${T.z} in area <b>${e(T.area.name)}</b>)`;
  }
  if (M.mind) specialRoleDescription = `Role: <b>${e(M.mind.assignedRole ?? "")}</b>; Antagonist: <font color='red'><b>${e(M.mind.specialRole ?? "")}</b></font>`;
  else specialRoleDescription = "Role: <i>Mind datum missing</i> Antagonist: <i>Mind datum missing</i>";
  if (M instanceof Living) {
    const L = M;
    let status = "";
    switch (M.stat) {
      case Stat.Conscious: status = "Alive"; break;
      case Stat.SoftCrit: status = "<font color='orange'><b>Dying</b></font>"; break;
      case Stat.Unconscious: status = `<font color='orange'><b>${L.inCritical() ? "Unconscious and Dying" : "Unconscious"}</b></font>`; break;
      case Stat.Dead: status = "<font color='red'><b>Dead</b></font>"; break;
    }
    healthDescription = `Status = ${status}`;
    healthDescription += `<BR>Oxy: ${L.getOxyLoss()} - Tox: ${L.getToxLoss()} - Fire: ${L.getFireLoss()} - Brute: ${L.getBruteLoss()} - Clone: ${L.getCloneLoss()} - Brain: ${L.getOrganLoss("brain")} - Stamina: ${L.getStaminaLoss()}`;
  } else healthDescription = "This mob type has no health to speak of.";
  // atom.gender, NEUTER unless the mob has one
  const gender = M instanceof Human ? M.gender : "neuter";
  const genderDescription = gender === "male" || gender === "female" ? gender : `<font color='red'><b>${gender}</b></font>`;
  p.toChat(`<b>Info about ${e(M.name)}:</b> `);
  p.toChat(`Mob type = ${M.type}; Gender = ${genderDescription} Damage = ${healthDescription}`);
  p.toChat(`Name = <b>${e(M.name)}</b>; Real_name = ${e(M.realName)}; Mind_name = ${M.mind ? e(M.mind.name ?? "") : ""}; Key = <b>${e(M.userkey ?? "")}</b>;`);
  p.toChat(`Location = ${locationDescription};`);
  p.toChat(specialRoleDescription);
  p.toChat(adminFullMontyNoname(M));
}

registerUI("holder", async (p, action, params) => {
  if (action !== "topic") return;
  await holderTopic(p, params);
});
