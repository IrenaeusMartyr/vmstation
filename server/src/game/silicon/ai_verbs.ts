// The AI Commands verbs (ai.dm, eye.dm, tracking.dm). Kept apart from the AI mob so that the verb list loads first
import { radialImage } from "../radial";
import type { Player } from "../../net/player";
import { AI, AI_CORE_DISPLAY_SCREENS, Cyborg, resolveAiIcon } from "../mobs/silicon";
import type { Mob } from "../../engine/mob";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { registerUI } from "../ui";
import { voxSounds, playVoxWord, VOX_DELAY } from "./vox";
import { SSshuttle, ShuttleMode, CALL_SHUTTLE_REASON_LENGTH } from "../shuttle/emergency";
import { CommsConsole } from "../machinery/comms";
import { MAX_MESSAGE_LEN } from "../speech";
import { log, LogCategory } from "../../log";

// AI Commands
const isAI = (p: Player) => p.mob instanceof AI;
addVerb({ name: "ai_show_cameras", label: "Show Camera List", category: "AI Commands", available: isAI, run: (p) => void (p.mob as AI).showCameraList() });
addVerb({ name: "ai_alerts", label: "Show Alerts", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).aiAlerts() });
addVerb({ name: "ai_camera_light", label: "Toggle Camera Lights", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).toggleCameraLight() });
addVerb({ name: "ai_anchor", label: "Toggle Floor Bolts", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).toggleAnchor() });
addVerb({ name: "ai_network", label: "Jump To Network", category: "AI Commands", available: isAI, run: (p) => void (p.mob as AI).aiNetworkChange() });
addVerb({ name: "ai_deploy_shell", label: "Deploy to Shell", category: "AI Commands", available: isAI, run: (p) => void world.events.emit("aiDeployShell", p.mob as AI, null) });
addVerb({ name: "ai_acceleration", label: "Toggle Camera Acceleration", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).toggleAcceleration() });
addVerb({
  name: "ai_track",
  label: "Track With Camera",
  category: "AI Commands",
  available: isAI,
  run: (p) => void (p.mob as AI).aiCameraTrack(),
});

// ---- VOX (say.dm) ----
/** The last vocal announcement, shared by every AI */
let announcingVox = 0;
addVerb({
  name: "ai_announcement_help",
  label: "Announcement Help",
  category: "AI Commands",
  available: isAI,
  run: (p) => {
    const ai = p.mob as AI;
    if (ai.incapacitated()) return;
    let dat = "<font class='bad'>WARNING:</font> Misuse of the announcement system will get you job banned.<br><br>Here is a list of words you can type into the 'Announcement' button to create sentences to vocally announce to everyone on the same level at you.<br><ul><li>You can also click on the word to PREVIEW it.</li><li>You can only say 30 words for every announcement.</li><li>Do not use punctuation as you would normally, if you want a pause you can use the full stop and comma characters by separating them with spaces, like so: 'Alpha . Test , Bravo'.</li><li>Numbers are in word format, e.g. eight, sixty, etc </li><li>Sound effects begin with an 's' before the actual word, e.g. scensor</li><li>Use Ctrl+F to see if a word exists in the list.</li></ul><hr>";
    dat += Object.keys(voxSounds()).map((w) => `<a data-act='say_word' data-p='${escapeHtml(JSON.stringify({ word: w }))}'>${escapeHtml(w.charAt(0).toUpperCase() + w.slice(1))}</a>`).join(" / ");
    p.openWindow({ id: "aivox:help", kind: "browse", title: "Announcement Help", width: 500, height: 400, data: { html: dat } });
  },
});
registerUI("aivox", (p, action, params) => {
  if (action === "say_word" && p.mob instanceof AI) playVoxWord(String(params.word ?? ""), null, p.mob);
});
addVerb({
  name: "ai_vox",
  label: "Make Vox Announcement",
  category: "AI Commands",
  available: isAI,
  run: (p) => void announcement(p.mob as AI),
});
/** announcement() */
async function announcement(ai: AI) {
  if (announcingVox > world.time) return void ai.toChat(`<span class='notice'>Please wait ${Math.ceil((announcingVox - world.time) / 1000)} seconds.</span>`);
  const message = await prompts.text(ai, "Announcement", "WARNING: Misuse of this verb can result in you being job banned. More help is available in 'Announcement Help'", 1024);
  if (message !== null) ai.lastVoxAnnouncement = message;
  if (!message || announcingVox > world.time) return;
  if (ai.incapacitated()) return;
  if (ai.controlDisabled) return void ai.toChat("<span class='warning'>Wireless interface disabled, unable to interact with announcement PA.</span>");
  let words = message.trim().split(" ");
  if (words.length > 30) words = words.slice(0, 30);
  words = words.map((w) => w.trim().toLowerCase()).filter((w) => w);
  const incorrect = words.filter((w) => !voxSounds()[w]);
  if (incorrect.length) return void ai.toChat(`<span class='notice'>These words are not available on the announcement system: ${escapeHtml(incorrect.join(", "))}.</span>`);
  announcingVox = world.time + VOX_DELAY;
  log(LogCategory.Game, `${ai.userkey}/${ai.name} made a vocal announcement with the following message: ${message}.`);
  for (const w of words) playVoxWord(w, ai.z, null);
}
world.events.on("aiVoxAnnouncement", (ai: AI) => void announcement(ai));

// ---- the hologram (ai.dm ai_hologram_change) ----
const ANIMALS: Record<string, [string, string]> = {
  bear: ["icons/mob/animal", "bear"], carp: ["icons/mob/animal", "carp"], chicken: ["icons/mob/animal", "chicken_brown"], corgi: ["icons/mob/pets", "corgi"],
  cow: ["icons/mob/animal", "cow"], crab: ["icons/mob/animal", "crab"], fox: ["icons/mob/pets", "fox"], goat: ["icons/mob/animal", "goat"],
  cat: ["icons/mob/pets", "cat"], cat2: ["icons/mob/pets", "cat2"], poly: ["icons/mob/animal", "parrot_fly"], pug: ["icons/mob/pets", "pug"], spider: ["icons/mob/animal", "guard"],
};
const UNIQUE: Record<string, [string, string]> = {
  default: ["icons/mob/ai", "default"], "floating face": ["icons/mob/ai", "floating face"], "xeno queen": ["icons/mob/alien", "alienq"], horror: ["icons/mob/ai", "horror"],
};
addVerb({
  name: "ai_hologram",
  label: "Change Hologram",
  category: "AI Commands",
  available: isAI,
  run: async (p) => {
    const ai = p.mob as AI;
    if (ai.incapacitated()) return;
    const kind = await prompts.choose(ai, "Would you like to select a hologram based on a crew member, an animal, or switch to a unique avatar?", ["Crew Member", "Unique", "Animal"]);
    if (kind === "Crew Member") {
      // The locked records' images: names, ranks and how they looked when they joined
      const { dataCore } = await import("../datacore");
      const personnel = new Map<string, NonNullable<(typeof dataCore.locked)[number]["fields"]["image"]>>();
      for (const t of dataCore.locked) if (t.fields.image) personnel.set(`${t.fields.name}: ${t.fields.rank}`, t.fields.image);
      if (!personnel.size) return void (await prompts.alert(ai, "No suitable records found. Aborting.", "", ["OK"]));
      const input = await prompts.choose(ai, "Select a crew member:", [...personnel.keys()]);
      const image = input ? personnel.get(input) : null;
      if (image) ai.holoIcon = { icon: image[0].icon, state: image[0].state, overlays: image.slice(1).map((l) => ({ icon: l.icon, state: l.state, color: l.color })) };
    } else if (kind === "Animal") {
      const input = await prompts.choose(ai, "Please select a hologram:", Object.keys(ANIMALS));
      if (input) ai.holoIcon = { icon: ANIMALS[input][0], state: ANIMALS[input][1] };
    } else if (kind === "Unique") {
      const input = await prompts.choose(ai, "Please select a hologram:", Object.keys(UNIQUE));
      if (input) ai.holoIcon = { icon: UNIQUE[input][0], state: UNIQUE[input][1] };
    }
  },
});

// ---- the core display (ai.dm pick_icon, GLOB.ai_core_display_screens) ----
addVerb({
  name: "ai_core_display",
  label: "Set AI Core Display",
  category: "AI Commands",
  available: (p) => p.mob instanceof AI && !(p.mob as AI).core.startsWith("llm:"),
  run: async (p) => {
    const ai = p.mob as AI;
    if (ai.incapacitated()) return;
    ai.viewCore();
    const iconstates = AI_CORE_DISPLAY_SCREENS.map((option) => ({ key: option, image: radialImage(ai.icon, option === "Random" ? "ai-random" : resolveAiIcon(option)) }));
    const choice = await prompts.radial(ai, ai, iconstates, { radius: 42 });
    if (!choice || ai.incapacitated()) return;
    ai.displayIconOverride = choice;
    ai.setCoreDisplayIcon(choice);
  },
});

// ---- robot control (ai.dm botcall) ----
addVerb({
  name: "ai_botcall",
  label: "Access Robot Control",
  category: "AI Commands",
  available: isAI,
  run: (p) => openBotcall(p.mob as AI),
});
function openBotcall(ai: AI) {
  if (ai.incapacitated()) return;
  if (ai.controlDisabled) return void ai.toChat("<span class='warning'>Wireless control is disabled.</span>");
  const z = ai.getTurf()?.z;
  let d = "<a data-act='botrefresh'>Query network status</a><br><table width='100%'><tr><td width='40%'><h3>Name</h3></td><td width='30%'><h3>Status</h3></td><td width='30%'><h3>Location</h3></td><td width='10%'><h3>Control</h3></td></tr>";
  for (const B of world.mobs) {
    const bot = B as Mob & { remoteDisabled?: boolean; hacked?: boolean; model?: string; modeText?(): string };
    if (!B.isType("/mob/living/simple_animal/bot") || B.stat === Stat.Dead || B.z !== z || bot.remoteDisabled) continue;
    const id = escapeHtml(JSON.stringify({ bot: B.id }));
    d += `<tr><td width='30%'>${bot.hacked ? "<span class='bad'>(!)</span>" : ""} ${escapeHtml(B.name)} (${escapeHtml(bot.model ?? "")})</td><td width='30%'>${escapeHtml(bot.modeText?.() ?? "Idle")}</td><td width='30%'>${escapeHtml(B.getTurf()?.area.name ?? "")}</td><td width='10%'><a data-act='interface' data-p='${id}'>Interface</a></td><td width='10%'><a data-act='callbot' data-p='${id}'>Call</a></td></tr>`;
  }
  ai.client?.openWindow({ id: "aibot:call", kind: "browse", title: "Remote Robot Control", width: 700, height: 400, data: { html: d + "</table>" } });
}
registerUI("aibot", (p, action, params) => {
  const ai = p.mob;
  if (!(ai instanceof AI) || ai.incapacitated()) return;
  if (action === "botrefresh") return openBotcall(ai);
  const B = world.get(Number(params.bot)) as (Mob & { remoteDisabled?: boolean }) | null;
  if (!B || B.stat === Stat.Dead || B.remoteDisabled || ai.controlDisabled) return;
  if (action === "callbot") {
    if (ai.callBotCooldown > world.time) return void ai.toChat("<span class='danger'>Error: Your last call bot command is still processing, please wait for the bot to finish calculating a route.</span>");
    ai.bot = B;
    ai.waypointMode = true;
    ai.toChat("<span class='notice'>Set your waypoint by clicking on a valid location free of obstructions.</span>");
  } else if (action === "interface") B.attackAI(ai);
});

// ---- the radio (ai.dm control_integrated_radio, silicon.dm set_autosay) ----
addVerb({
  name: "ai_radio",
  label: "Transceiver Settings",
  category: "AI Commands",
  available: isAI,
  run: (p) => {
    const ai = p.mob as AI;
    if (ai.incapacitated()) return;
    ai.toChat("Accessing Subspace Transceiver control...");
    ai.radio?.attackSelf(ai);
  },
});
addVerb({
  name: "ai_autosay",
  label: "Set Auto Announce Mode",
  category: "AI Commands",
  available: isAI,
  run: (p) => {
    const ai = p.mob as AI;
    if (ai.incapacitated()) return;
    void ai.setAutosay();
  },
});

/** ai_call_shuttle(): the AI's button for calling the shuttle */
async function aiCallShuttle(ai: AI) {
  if (ai.controlDisabled) {
    ai.toChat("<span class='warning'>Wireless control is disabled!</span>");
    return;
  }
  const reason = await prompts.text(ai, "Confirm Shuttle Call", `What is the nature of your emergency? (${CALL_SHUTTLE_REASON_LENGTH} characters required.)`, MAX_MESSAGE_LEN);
  if (ai.incapacitated()) return;
  if (reason?.trim()) SSshuttle.requestEvac(ai, reason);
  // Hack to display the shuttle timer
  if (SSshuttle.mode !== ShuttleMode.Idle && SSshuttle.mode !== ShuttleMode.Recall) {
    const C = [...world.instancesOf(CommsConsole)][0];
    C?.postStatus("shuttle", "");
  }
}
world.events.on("aiCallShuttle", (ai: AI) => void aiCallShuttle(ai));

// An EMP surge in the core can call the shuttle (ai_defense.dm emp_act)
world.events.on("aiEmpSurge", (ai: AI) => {
  SSshuttle.requestEvac(ai, "ALERT: Energy surge detected in AI core! Station integrity may be compromised! Initiati--%m091#ar-BZZT");
});


// show_laws_verb() (ai/laws.dm)
addVerb({
  name: "ai_show_laws",
  label: "Show Laws",
  category: "AI Commands",
  available: isAI,
  run: (p) => {
    const ai = p.mob as AI;
    if (ai.stat === Stat.Dead) return;
    ai.showLaws();
  },
});

// Robot Commands (robot.dm, robot/laws.dm, robot/emote.dm); State Laws and the auto announce mode won't work if dead
const isCyborg = (p: Player) => p.mob instanceof Cyborg;
const borg = (p: Player) => p.mob as Cyborg;
addVerb({ name: "robot_alerts", label: "Show Alerts", category: "Robot Commands", available: isCyborg, run: (p) => borg(p).robotAlerts() });
addVerb({ name: "robot_unlock_cover", label: "Unlock Cover", category: "Robot Commands", available: isCyborg, run: (p) => void borg(p).unlockOwnCover() });
addVerb({ name: "robot_state_laws", label: "State Laws", category: "Robot Commands", available: isCyborg, run: (p) => {
  if (borg(p).stat !== Stat.Dead) borg(p).checklaws();
} });
addVerb({ name: "robot_autosay", label: "Set Auto Announce Mode", category: "Robot Commands", available: isCyborg, run: (p) => {
  if (borg(p).stat !== Stat.Dead) void borg(p).setAutosay();
} });
addVerb({ name: "robot_show_laws", label: "Show Laws", category: "Robot Commands", available: isCyborg, run: (p) => {
  if (borg(p).stat !== Stat.Dead) borg(p).showLaws();
} });
addVerb({ name: "robot_powerwarn", label: "Power Warning", category: "Robot Commands", available: isCyborg, run: (p) => borg(p).powerWarning() });
addVerb({ name: "robot_mode", label: "Activate Held Object", category: "IC", available: isCyborg, run: (p) => borg(p).activateHeldObject() });
