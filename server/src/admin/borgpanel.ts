// verbs/borgpanel.dm: the borg panel. A cyborg's emag, lockdown and scrambled codes, its cell, radio channels, module,
// upgrades, master AI and lawsync, on the borgopanel window.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { isSubtype, resolvedVars, subtypesOf } from "../engine/typetree";
import { registerUI } from "../game/ui";
import { addVerb } from "../game/verbs";
import { prompts } from "../game/input";
import { messageAdmins } from "../game/announce";
import { keyName } from "../game/investigate";
import { adminLookupFlw } from "../game/admin_links";
import { RADIO_CHANNELS } from "../game/communications";
import { EncryptionKey } from "../game/radio";
import { AI, Cyborg } from "../game/mobs/silicon";
import { BorgNotify } from "../game/mobs/robot_module";
import { fullyReplaceCharacterName } from "../game/mobs/naming";
import type { BorgUpgrade } from "../game/silicon/borg_upgrades";
import type { Cell } from "../game/power/cell";
import { R_ADMIN } from "./rights";
import { pickClosestPath } from "./view_variables";

const RADIO_CHANNEL_COMMON = "Common";
const RADIO_CHANNEL_SYNDICATE = "Syndicate";
const MAX_NAME_LEN = 42;

/** The borg each admin's panel is open on */
const panels = new Map<Player, Cyborg>();
const WINDOW = "borgopanel:main";

/** open_borgopanel() */
export async function openBorgPanel(p: Player, borgo: Mob | null) {
  if (!p.checkRights(R_ADMIN) || !p.mob) return;
  if (!(borgo instanceof Cyborg)) {
    const silicons = [...world.mobs].filter((m) => m.isType("/mob/living/silicon"));
    const name = await prompts.choose(p.mob, "Select a borg", silicons.map((m) => `${m.name} (${m.id})`));
    borgo = silicons.find((m) => `${m.name} (${m.id})` === name) ?? null;
  }
  if (!(borgo instanceof Cyborg)) return p.toChat("<span class='warning'>Borg is required for borgpanel</span>");
  panels.set(p, borgo);
  p.openWindow({ id: WINDOW, kind: "borgopanel", title: "Borg Panel", width: 700, height: 700, data: uiData(borgo) });
}

/** ui_data() */
function uiData(borg: Cyborg) {
  const upgrades: { name: string; installed: boolean; type: string }[] = [];
  // hypospray is a dummy parent for hypospray upgrades
  for (const upgradetype of subtypesOf("/obj/item/borg/upgrade").filter((t) => t !== "/obj/item/borg/upgrade/hypospray")) {
    const v = resolvedVars(upgradetype);
    // Upgrade requires a different module
    if (typeof v.moduleType === "string" && v.moduleType && !borg.module.isType(v.moduleType)) continue;
    const installed = borg.contents.some((c) => c.type === upgradetype || isSubtype(c.type, upgradetype));
    upgrades.push({ name: String(v.name ?? upgradetype), installed, type: upgradetype });
  }
  const channels: { name: string; installed: boolean }[] = [];
  for (const k of Object.keys(RADIO_CHANNELS)) {
    if (k === RADIO_CHANNEL_COMMON) continue;
    channels.push({ name: k, installed: !!borg.radio && k in borg.radio.channels });
  }
  const cell = borg.cell;
  const modules = ["/obj/item/robot_module", ...subtypesOf("/obj/item/robot_module")].map((t) => ({ name: String(resolvedVars(t).name ?? t), type: t }));
  const ais = [{ name: "None", ref: "null", connected: borg.connectedAi === null }];
  for (const ai of world.instancesOf(AI)) ais.push({ name: ai.name, ref: String(ai.id), connected: borg.connectedAi === ai });
  return {
    borg: { ref: String(borg.id), name: borg.name, emagged: borg.emagged, active_module: borg.module.type, lawupdate: borg.lawupdate, lockdown: borg.lockcharge, scrambledcodes: borg.scrambledcodes },
    upgrades,
    laws: borg.laws ? borg.laws.getLawList(true) : [],
    channels,
    cell: cell ? { missing: false, maxcharge: cell.maxcharge, charge: cell.charge } : { missing: true, maxcharge: 1, charge: 0 },
    modules,
    ais,
  };
}

const adminText = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);

/** ui_act() */
async function uiAct(p: Player, borg: Cyborg, action: string, params: Record<string, unknown>) {
  const user = adminText(p);
  const report = (adminMsg: string, logMsg: string) => {
    messageAdmins(adminMsg);
    log(LogCategory.Admin, logMsg);
  };
  switch (action) {
    case "set_charge": {
      if (!borg.cell || !p.mob) return;
      const newcharge = await prompts.num(p.mob, borg.name, `New charge (0-${borg.cell.maxcharge}):`, borg.cell.charge);
      if (newcharge && borg.cell) {
        borg.cell.charge = Math.max(0, Math.min(newcharge, borg.cell.maxcharge));
        report(`${user} set the charge of ${adminLookupFlw(borg)} to ${borg.cell.charge}.`, `${user} set the charge of ${keyName(borg)} to ${borg.cell.charge}.`);
      }
      return;
    }
    case "remove_cell":
      borg.cell?.qdel();
      borg.cell = null;
      report(`${user} deleted the cell of ${adminLookupFlw(borg)}.`, `${user} deleted the cell of ${keyName(borg)}.`);
      return;
    case "change_cell": {
      const chosen = await pickClosestPath(p, null, ["/obj/item/stock_parts/cell"]);
      if (!chosen) return;
      if (borg.cell) {
        borg.cell.qdel();
        borg.cell = null;
      }
      const newCell = world.spawn<Cell>(chosen, borg);
      borg.cell = newCell;
      newCell.charge = newCell.maxcharge;
      report(`${user} changed the cell of ${adminLookupFlw(borg)} to ${newCell.name}.`, `${user} changed the cell of ${keyName(borg)} to ${newCell.name}.`);
      return;
    }
    case "toggle_emagged":
      borg.setEmagged(!borg.emagged);
      if (borg.emagged) report(`${user} emagged ${adminLookupFlw(borg)}.`, `${user} emagged ${keyName(borg)}.`);
      else report(`${user} un-emagged ${adminLookupFlw(borg)}.`, `${user} un-emagged ${keyName(borg)}.`);
      return;
    case "toggle_lawupdate":
      borg.lawupdate = !borg.lawupdate;
      if (borg.lawupdate) report(`${user} enabled lawsync on ${adminLookupFlw(borg)}.`, `${user} enabled lawsync on ${keyName(borg)}.`);
      else report(`${user} disabled lawsync on ${adminLookupFlw(borg)}.`, `${user} disabled lawsync on ${keyName(borg)}.`);
      return;
    case "toggle_lockdown":
      borg.setLockdown(!borg.lockcharge);
      if (borg.lockcharge) report(`${user} locked down ${adminLookupFlw(borg)}.`, `${user} locked down ${keyName(borg)}.`);
      else report(`${user} released ${adminLookupFlw(borg)} from lockdown.`, `${user} released ${keyName(borg)} from lockdown.`);
      return;
    case "toggle_scrambledcodes":
      borg.scrambledcodes = !borg.scrambledcodes;
      if (borg.scrambledcodes) report(`${user} enabled scrambled codes on ${adminLookupFlw(borg)}.`, `${user} enabled scrambled codes on ${keyName(borg)}.`);
      else report(`${user} disabled scrambled codes on ${adminLookupFlw(borg)}.`, `${user} disabled scrambled codes on ${keyName(borg)}.`);
      return;
    case "rename": {
      if (!p.mob) return;
      const newName = (await prompts.text(p.mob, "Input a name", "What would you like to name this cyborg?", MAX_NAME_LEN, borg.realName))?.trim();
      if (!newName) return;
      report(`${user} renamed ${adminLookupFlw(borg)} to ${newName}.`, `${user} renamed ${keyName(borg)} to ${newName}.`);
      fullyReplaceCharacterName(borg, borg.realName, newName);
      return;
    }
    case "toggle_upgrade": {
      const upgradepath = String(params.upgrade ?? "");
      if (!upgradepath.startsWith("/obj/item/borg/upgrade")) return;
      const installedupgrade = borg.contents.find((c): c is BorgUpgrade => c instanceof Item && c.isType(upgradepath)) as BorgUpgrade | undefined;
      if (installedupgrade) {
        installedupgrade.deactivate(borg, p.mob);
        borg.upgrades = borg.upgrades.filter((u) => u !== installedupgrade);
        report(`${user} removed the ${installedupgrade.name} upgrade from ${adminLookupFlw(borg)}.`, `${user} removed the ${installedupgrade.name} upgrade from ${keyName(borg)}.`);
        installedupgrade.qdel();
      } else {
        const upgrade = world.spawn<BorgUpgrade>(upgradepath, borg);
        if (p.mob) upgrade.action(borg, p.mob);
        borg.upgrades.push(upgrade);
        report(`${user} added the ${upgrade.name} borg upgrade to ${adminLookupFlw(borg)}.`, `${user} added the ${upgrade.name} borg upgrade to ${keyName(borg)}.`);
      }
      return;
    }
    case "toggle_radio": {
      const radio = borg.radio;
      const channel = String(params.channel ?? "");
      if (!radio || !channel) return;
      // We're removing a channel
      if (channel in radio.channels) {
        // There's no encryption key. This shouldn't happen but we can cope
        if (!(radio.keyslot instanceof EncryptionKey)) {
          delete radio.channels[channel];
          if (channel === RADIO_CHANNEL_SYNDICATE) radio.syndie = false;
          else if (channel === "CentCom") radio.independent = false;
        } else {
          delete radio.keyslot.channels[channel];
          if (channel === RADIO_CHANNEL_SYNDICATE) radio.keyslot.syndie = false;
          else if (channel === "CentCom") radio.keyslot.independent = false;
        }
        report(`${user} removed the ${channel} radio channel from ${adminLookupFlw(borg)}.`, `${user} removed the ${channel} radio channel from ${keyName(borg)}.`);
      } else {
        // Assert that an encryption key exists
        if (!(radio.keyslot instanceof EncryptionKey)) radio.keyslot = world.spawn<EncryptionKey>("/obj/item/encryptionkey", radio);
        const key = radio.keyslot as EncryptionKey;
        key.channels[channel] = 1;
        if (channel === RADIO_CHANNEL_SYNDICATE) key.syndie = true;
        else if (channel === "CentCom") key.independent = true;
        report(`${user} added the ${channel} radio channel to ${adminLookupFlw(borg)}.`, `${user} added the ${channel} radio channel to ${keyName(borg)}.`);
      }
      radio.recalculateChannels();
      return;
    }
    case "setmodule": {
      const newmodulepath = String(params.module ?? "");
      if (newmodulepath === "/obj/item/robot_module" || isSubtype(newmodulepath, "/obj/item/robot_module")) {
        await borg.module.transformTo(newmodulepath);
        report(`${user} changed the module of ${adminLookupFlw(borg)} to ${newmodulepath}.`, `${user} changed the module of ${keyName(borg)} to ${newmodulepath}.`);
      }
      return;
    }
    case "slavetoai": {
      const target = world.get(Number(params.slavetoai));
      const newai = target instanceof AI ? target : null;
      if (newai && newai !== borg.connectedAi) {
        borg.notifyAi(BorgNotify.Disconnect);
        if (borg.shell) borg.undeploy();
        borg.connectedAi = newai;
        borg.notifyAi(BorgNotify.NewBorg);
        report(`${user} slaved ${adminLookupFlw(borg)} to the AI ${adminLookupFlw(newai)}.`, `${user} slaved ${keyName(borg)} to the AI ${keyName(newai)}.`);
      } else if (params.slavetoai === "null") {
        borg.notifyAi(BorgNotify.Disconnect);
        if (borg.shell) borg.undeploy();
        borg.connectedAi = null;
        report(`${user} freed ${adminLookupFlw(borg)} from being slaved to an AI.`, `${user} freed ${keyName(borg)} from being slaved to an AI.`);
      }
      if (borg.lawupdate) borg.lawsync();
      return;
    }
  }
}

registerUI("borgopanel", async (p, action, params) => {
  // admin_state
  if (!p.checkRights(R_ADMIN)) return;
  const borg = panels.get(p);
  if (!borg || borg.destroyed) return;
  await uiAct(p, borg, action, params);
  if (!borg.destroyed) p.updateWindow(WINDOW, uiData(borg));
});

addVerb({ name: "open_borgopanel", label: "Show Borg Panel", category: "Admin", rights: R_ADMIN, run: (p, a) => {
  const M = a.id !== undefined ? world.get<Mob>(Number(a.id)) ?? null : null;
  void openBorgPanel(p, M);
} });
