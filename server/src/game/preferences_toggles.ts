// The Preferences verbs (client/preferences_toggles.dm): the Settings menu's toggles, each saving the preferences and
// saying what it does now, the ghost customisation, and the admins' own switches (Prefs - Admin)
import type { Player, Preferences } from "../net/player";
import { GhostAccs, GhostOthers } from "../net/player";
import { R_ADMIN } from "../admin/rights";
import { settings } from "../config";
import { addVerb } from "./verbs";
import { prompts } from "./input";
import { SSblackbox, FeedbackType } from "./blackbox";
import { savePreferences, showChoices, registerToggleVerb, setPrefsTab, sanitizeOoccolor } from "./preferences";
import { playTitleMusic, stopTitleMusic, stopShipHum } from "./ambience";
import { Observer, GHOST_FORMS, GHOST_ORBITS } from "./mobs/observer";
import { chatOutputOf } from "./chat_output";

type Switch = { [K in keyof Preferences]-?: Preferences[K] extends boolean ? K : never }[keyof Preferences];

/** A TOGGLE_CHECKBOX verb: flip it, save, say so, and count it under preferences_verb */
function toggle(p: Player, pref: Switch, stat: string, say: (on: boolean) => string, after?: (on: boolean) => void, statOn: (on: boolean) => boolean = (on) => on) {
  p.prefs[pref] = !p.prefs[pref];
  const on = p.prefs[pref];
  savePreferences(p);
  p.toChat(say(on));
  after?.(on);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "preferences_verb", 1, [stat, statOn(on) ? "Enabled" : "Disabled"]);
}

addVerb({ name: "game_preferences", label: "Game Preferences", category: "Preferences", run: (p) => {
  setPrefsTab(p, 1);
  showChoices(p);
} });

// Settings > Ghost > Chat Box Spam
addVerb({ name: "toggle_ghost_ears", label: "Show/Hide GhostEars", category: "Preferences", run: (p) => toggle(p, "ghostEars", "Toggle Ghost Ears", (on) => `As a ghost, you will now ${on ? "see all speech in the world" : "only see speech from nearby mobs"}.`) });
addVerb({ name: "toggle_ghost_sight", label: "Show/Hide GhostSight", category: "Preferences", run: (p) => toggle(p, "ghostSight", "Toggle Ghost Sight", (on) => `As a ghost, you will now ${on ? "see all emotes in the world" : "only see emotes from nearby mobs"}.`) });
addVerb({ name: "toggle_ghost_whispers", label: "Show/Hide GhostWhispers", category: "Preferences", run: (p) => toggle(p, "ghostWhispers", "Toggle Ghost Whispers", (on) => `As a ghost, you will now ${on ? "see all whispers in the world" : "only see whispers from nearby mobs"}.`) });
addVerb({ name: "toggle_ghost_radio", label: "Show/Hide GhostRadio", category: "Preferences", run: (p) => toggle(p, "ghostRadio", "Toggle Ghost Radio", (on) => `As a ghost, you will now ${on ? "see radio chatter" : "not see radio chatter"}.`) });
addVerb({ name: "toggle_ghost_pda", label: "Show/Hide GhostPDA", category: "Preferences", run: (p) => toggle(p, "ghostPda", "Toggle Ghost PDA", (on) => `As a ghost, you will now ${on ? "see all pda messages in the world" : "only see pda messages from nearby mobs"}.`) });
// Events: DISABLE_DEATHRATTLE / DISABLE_ARRIVALRATTLE, kept here the right way round
addVerb({ name: "toggle_deathrattle", label: "Toggle Deathrattle", category: "Preferences", run: (p) => toggle(p, "deathrattle", "Toggle Deathrattle", (on) => `You will ${on ? "now" : "no longer"} get messages when a sentient mob dies.`) });
addVerb({ name: "toggle_arrivalrattle", label: "Toggle Arrivalrattle", category: "Preferences", run: (p) => toggle(p, "arrivalrattle", "Toggle Arrivalrattle", (on) => `You will ${on ? "now" : "no longer"} get messages when someone joins the station.`) });
addVerb({ name: "togglemidroundantag", label: "Toggle Midround Antagonist", category: "Preferences", run: (p) => toggle(p, "allowMidroundAntag", "Toggle Midround Antag", (on) => `You will ${on ? "now" : "no longer"} be considered for midround antagonist positions.`) });

// Settings > Sound
addVerb({ name: "toggletitlemusic", label: "Hear/Silence Lobby Music", category: "Preferences", run: (p) => toggle(p, "lobbyMusic", "Toggle Lobby Music", (on) => (on ? "You will now hear music in the game lobby." : "You will no longer hear music in the game lobby."), (on) => {
  if (!on) stopTitleMusic(p);
  else if (p.inLobby) playTitleMusic(p);
}) });
addVerb({ name: "togglemidis", label: "Hear/Silence Midis", category: "Preferences", run: (p) => toggle(p, "hearMidis", "Toggle Hearing Midis", (on) => (on ? "You will now hear any sounds uploaded by admins." : "You will no longer hear sounds uploaded by admins"), (on) => {
  if (on) return;
  p.sendSound({ file: "", volume: 0, channel: "admin", stop: true });
  const C = chatOutputOf(p);
  if (C.loaded) C.stopMusic();
}) });
addVerb({ name: "toggle_instruments", label: "Hear/Silence Instruments", category: "Preferences", run: (p) => toggle(p, "hearInstruments", "Toggle Instruments", (on) => (on ? "You will now hear people playing musical instruments." : "You will no longer hear musical instruments.")) });
addVerb({ name: "Toggle_Soundscape", label: "Hear/Silence Ambience", category: "Preferences", run: (p) => toggle(p, "hearAmbience", "Toggle Ambience", (on) => (on ? "You will now hear ambient sounds." : "You will no longer hear ambient sounds."), (on) => {
  if (on) return;
  p.sendSound({ file: "", volume: 0, channel: "ambience", stop: true });
  p.sendSound({ file: "", volume: 0, channel: "buzz", stop: true });
}) });
addVerb({ name: "toggle_ship_ambience", label: "Hear/Silence Ship Ambience", category: "Preferences", run: (p) => toggle(p, "hearShipAmbience", "Toggle Ship Ambience", (on) => (on ? "You will now hear ship ambience." : "You will no longer hear ship ambience."), (on) => {
  if (!on) stopShipHum(p);
}) });
addVerb({ name: "toggle_announcement_sound", label: "Hear/Silence Announcements", category: "Preferences", run: (p) => toggle(p, "hearAnnouncements", "Toggle Announcement Sound", (on) => `You will now ${on ? "hear announcement sounds" : "no longer hear announcements"}.`) });
addVerb({ name: "stop_client_sounds", label: "Stop Sounds", category: "Preferences", run: (p) => {
  // SEND_SOUND(usr, sound(null)): everything stops
  p.sendSound({ file: "", volume: 0, stop: true });
  const C = chatOutputOf(p);
  if (C.loaded) C.stopMusic();
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "preferences_verb", 1, ["Stop Self Sounds"]);
} });

addVerb({ name: "listen_ooc", label: "Show/Hide OOC", category: "Preferences", run: (p) => toggle(p, "listenOoc", "Toggle Seeing OOC", (on) => `You will ${on ? "now" : "no longer"} see messages on the OOC channel.`) });
addVerb({ name: "listen_bank_card", label: "Show/Hide Income Updates", category: "Preferences", run: (p) => toggle(p, "listenBankCard", "Toggle Income Notifications", (on) => `You will ${on ? "now" : "no longer"} be notified when you get paid.`) });

// ---- the ghost's looks ----

const ghostOf = (p: Player) => (p.mob instanceof Observer ? p.mob : null);

/** pick_form(): BYOND members only in the original; everyone here (issue #26) */
async function pickForm(p: Player) {
  const newForm = await prompts.choose(p, "Choose your ghostly form:", GHOST_FORMS);
  if (!newForm) return;
  p.prefs.ghostForm = newForm;
  savePreferences(p);
  ghostOf(p)?.updateGhostIcon(newForm);
}

/** pick_ghost_orbit() */
async function pickGhostOrbit(p: Player) {
  const newOrbit = await prompts.choose(p, "Choose your ghostly orbit:", GHOST_ORBITS);
  if (!newOrbit) return;
  p.prefs.ghostOrbit = newOrbit;
  savePreferences(p);
  const O = ghostOf(p);
  if (O) O.ghostOrbit = newOrbit;
}

/** pick_ghost_accs() */
async function pickGhostAccs(p: Player) {
  const choice = await prompts.alert(p, "Do you want your ghost to show full accessories where possible, hide accessories but still use the directional sprites where possible, or also ignore the directions and stick to the default sprites?", "", ["full accessories", "only directional sprites", "default sprites"]);
  const accs = ({ "full accessories": GhostAccs.Full, "only directional sprites": GhostAccs.Dir, "default sprites": GhostAccs.None } as Record<string, GhostAccs>)[choice ?? ""];
  if (!accs) return;
  p.prefs.ghostAccs = accs;
  savePreferences(p);
  ghostOf(p)?.updateGhostIcon();
}

addVerb({ name: "pick_ghost_customization", label: "Ghost Customization", category: "Preferences", run: async (p) => {
  switch (await prompts.alert(p, "Which setting do you want to change?", "", ["Ghost Form", "Ghost Orbit", "Ghost Accessories"])) {
    case "Ghost Form":
      return pickForm(p);
    case "Ghost Orbit":
      return pickGhostOrbit(p);
    case "Ghost Accessories":
      return pickGhostAccs(p);
  }
} });

addVerb({ name: "pick_ghost_others", label: "Ghosts of Others", category: "Preferences", run: async (p) => {
  const choice = await prompts.alert(p, "Do you want the ghosts of others to show up as their own setting, as their default sprites or always as the default white ghost?", "", ["Their Setting", "Default Sprites", "White Ghost"]);
  const others = ({ "Their Setting": GhostOthers.TheirSetting, "Default Sprites": GhostOthers.DefaultSprite, "White Ghost": GhostOthers.Simple } as Record<string, GhostOthers>)[choice ?? ""];
  if (!others) return;
  p.prefs.ghostOthers = others;
  savePreferences(p);
  ghostOf(p)?.updateSight();
} });

addVerb({ name: "toggle_intent_style", label: "Toggle Intent Selection Style", category: "Preferences", run: (p) => {
  p.prefs.intentStyle = !p.prefs.intentStyle;
  p.toChat(p.prefs.intentStyle ? "Clicking directly on intents selects them." : "Clicking on intents rotates selection clockwise.");
  savePreferences(p);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "preferences_verb", 1, ["Toggle Intent Selection", p.prefs.intentStyle ? "Enabled" : "Disabled"]);
} });

addVerb({ name: "toggle_ghost_hud_pref", label: "Toggle Ghost HUD", category: "Preferences", run: (p) => {
  p.prefs.ghostHud = !p.prefs.ghostHud;
  p.toChat(`Ghost HUD will now be ${p.prefs.ghostHud ? "visible" : "hidden"}.`);
  savePreferences(p);
  if (ghostOf(p)) p.mob!.updateHud();
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "preferences_verb", 1, ["Toggle Ghost HUD", p.prefs.ghostHud ? "Enabled" : "Disabled"]);
} });

addVerb({ name: "toggle_inquisition", label: "Toggle Inquisitiveness", category: "Preferences", run: (p) => {
  p.prefs.inquisitiveGhost = !p.prefs.inquisitiveGhost;
  savePreferences(p);
  p.toChat(p.prefs.inquisitiveGhost ? "<span class='notice'>You will now examine everything you click on.</span>" : "<span class='notice'>You will no longer examine things you click on.</span>");
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "preferences_verb", 1, ["Toggle Ghost Inquisitiveness", p.prefs.inquisitiveGhost ? "Enabled" : "Disabled"]);
} });

// ---- Prefs - Admin ----

/** An admin switch: only for those holding a rank, counted under admin_toggle */
function adminToggle(p: Player, pref: Switch, stat: string, say: (on: boolean) => string) {
  if (!p.rank) return;
  p.prefs[pref] = !p.prefs[pref];
  savePreferences(p);
  p.toChat(say(p.prefs[pref]));
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, [stat, p.prefs[pref] ? "Enabled" : "Disabled"]);
}

const ADMIN_TOGGLES: readonly [name: string, label: string, rights: number, run: (p: Player) => void][] = [
  ["toggleadminhelpsound", "Hear/Silence Adminhelps", 0, (p) => adminToggle(p, "soundAdminhelp", "Toggle Adminhelp Sound", (on) => `You will ${on ? "now" : "no longer"} hear a sound when adminhelps arrive.`)],
  ["toggleannouncelogin", "Do/Don't Announce Login", 0, (p) => adminToggle(p, "announceLogin", "Toggle Login Announcement", (on) => `You will ${on ? "now" : "no longer"} have an announcement to other admins when you login.`)],
  ["toggle_hear_radio", "Show/Hide Radio Chatter", 0, (p) => adminToggle(p, "listenRadio", "Toggle Radio Chatter", (on) => `You will ${on ? "now" : "no longer"} see radio chatter from nearby radios or speakers`)],
  ["deadchat", "Show/Hide Deadchat", R_ADMIN, (p) => adminToggle(p, "listenDeadchat", "Toggle Deadchat Visibility", (on) => `You will ${on ? "now" : "no longer"} see deadchat.`)],
  ["toggleprayers", "Show/Hide Prayers", R_ADMIN, (p) => adminToggle(p, "listenPrayers", "Toggle Prayer Visibility", (on) => `You will ${on ? "now" : "no longer"} see prayerchat.`)],
  ["toggle_prayer_sound", "Hear/Silence Prayer Sounds", R_ADMIN, (p) => adminToggle(p, "soundPrayers", "Toggle Prayer Sounds", (on) => `You will ${on ? "now" : "no longer"} hear a sound when prayers arrive.`)],
];
for (const [name, label, rights, run] of ADMIN_TOGGLES) {
  addVerb({ name, label, category: "Prefs - Admin", rights, run });
  registerToggleVerb(name, run);
}

addVerb({ name: "colorasay", label: "Set Admin Say Color", category: "Prefs - Admin", rights: 0, run: async (p) => {
  if (!p.rank) return;
  if (!settings.game.allowAdminAsaycolor) return void p.toChat("Custom Asay color is currently disabled by the server.");
  const c = await prompts.colour(p, "ASAY color", "Please select your ASAY color.", p.prefs.asaycolor);
  if (c) {
    p.prefs.asaycolor = sanitizeOoccolor(c);
    savePreferences(p);
  }
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Set ASAY Color");
} });
addVerb({ name: "resetasaycolor", label: "Reset your Admin Say Color", category: "Prefs - Admin", rights: 0, run: (p) => {
  if (!p.rank) return;
  if (!settings.game.allowAdminAsaycolor) return void p.toChat("Custom Asay color is currently disabled by the server.");
  p.prefs.asaycolor = "#ff4500";
  savePreferences(p);
} });
