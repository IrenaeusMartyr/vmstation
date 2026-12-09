// PDA cartridges: the little chips that turn a PDA from a pager into a records terminal, a bot remote,
// a honk synthesizer or (with the right chip) a bomb detonator. Ported from items/devices/PDA/cart.dm,
// virus_cart.dm and the cartridge half of PDA.dm
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Pda } from "./items";
import { Signaler } from "./assembly";
import { Living } from "../mobs/living";
import { Bot, botsList } from "../mobs/bots/bot";
import { Mulebot } from "../mobs/bots/mulebot";
import { dataCore, findRecord, sortRecord, type DataRecord } from "../datacore";
import { PowerMonitor } from "../machinery/monitors";
import { statusDisplays } from "../machinery/status_display";
import { newsNetwork } from "../machinery/newscaster";
import { cargo, supplyShuttle } from "../cargo/cargo";
import { ShuttleMode } from "../shuttle/shuttle";
import { isStationLevel } from "../levels";
import { PodDoor } from "../machinery/doors";
import { healthScan } from "../medical/medical";
import { airOf } from "../atmos/air";
import { GasMixture } from "../atmos/gas";
import { REAGENTS } from "../reagents/holder";
import { explosion } from "../explosion";
import { addUplink, uplinkOf } from "../uplink/uplink";
import { stringsFile } from "../strings";
import { updateUIs, registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";

export const CART = {
  SECURITY: 1 << 0, ENGINE: 1 << 1, ATMOS: 1 << 2, MEDICAL: 1 << 3, MANIFEST: 1 << 4, CLOWN: 1 << 5, MIME: 1 << 6, JANITOR: 1 << 7,
  REAGENT_SCANNER: 1 << 8, NEWSCASTER: 1 << 9, REMOTE_DOOR: 1 << 10, STATUS_DISPLAY: 1 << 11, QUARTERMASTER: 1 << 12, HYDROPONICS: 1 << 13, DRONEPHONE: 1 << 14,
};

export class Cartridge extends Item {
  override type = "/obj/item/cartridge";
  /** Original `access` bitflags (named so it can't be mistaken for id card access) */
  cartAccess = 0;
  botAccessFlags = 0;
  remoteDoorId = "";
  spamEnabled = 0;
  charges = 0;
  telecrystals = 0;
  radio: Signaler | null = null;
  /** The general, medical and security records being viewed */
  active1: DataRecord | null = null;
  active2: DataRecord | null = null;
  active3: DataRecord | null = null;
  override initialize() {
    super.initialize();
    this.cartAccess = Number(initial(this.type, "access") ?? 0) | 0;
    if (this.isType("/obj/item/cartridge/signal") || this.isType("/obj/item/cartridge/rd") || this.isType("/obj/item/cartridge/captain")) {
      this.radio = world.spawn<Signaler>("/obj/item/assembly/signaler", this);
    }
  }
  has(flag: number) {
    return (this.cartAccess & flag) !== 0;
  }
  get virus() {
    return this.isType("/obj/item/cartridge/virus");
  }
  override attackBy(item: Item, user: Mob) {
    // F.R.A.M.E. carts get loaded with telecrystals to hand out
    if (this.isType("/obj/item/cartridge/virus/frame") && item.isType("/obj/item/stack/telecrystal")) {
      const n = (item as Item & { amount: number }).amount ?? 1;
      this.telecrystals += n;
      user.unequip(item, true);
      item.qdel();
      user.toChat(`<span class='notice'>You slot ${n} telecrystal${n === 1 ? "" : "s"} into ${escapeHtml(this.name)}. The next time it's used, it will also give telecrystals.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

const cartOf = (p: Pda) => (p.cartridge instanceof Cartridge ? p.cartridge : null);

world.events.on("pdaInit", (p: Pda) => {
  const d = initial<{ $type?: string } | string>(p.type, "defaultCartridge");
  const path = typeof d === "string" ? d : d?.$type;
  if (path && typeExists(path)) p.cartridge = world.spawn<Item>(path, p);
});

world.events.on("pdaAttackBy", (p: Pda, item: Item, user: Mob, out: { handled: boolean }) => {
  if (!(item instanceof Cartridge) || p.cartridge) return;
  if (!user.transferItemTo(item, p)) return;
  p.cartridge = item;
  user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into ${escapeHtml(p.name)}.</span>`);
  updateUIs(p);
  out.handled = true;
});

// ---- the program list (original PDA.dm main menu) ----
interface Prog { id: string; label: string; section: string }
function programs(p: Pda): Prog[] {
  const c = cartOf(p);
  const l: Prog[] = [];
  const add = (id: string, label: string, section: string) => l.push({ id, label, section });
  if (c) {
    if (c.has(CART.CLOWN)) add("honk", "Honk Synthesizer", "General"), add("trombone", "Sad Trombone", "General");
    if (c.has(CART.MANIFEST)) add("manifest", "View Crew Manifest", "General");
    if (c.has(CART.STATUS_DISPLAY)) add("status", "Set Status Display", "General");
    if (c.has(CART.ENGINE)) add("power", "Power Monitor", "Engineering");
    if (c.has(CART.MEDICAL)) add("medrec", "Medical Records", "Medical"), add("scan1", `${p.scanmode === 1 ? "Disable" : "Enable"} Medical Scanner`, "Medical");
    if (c.has(CART.SECURITY)) add("secrec", "Security Records", "Security");
    if (c.has(CART.QUARTERMASTER)) add("supply", "Supply Records", "Quartermaster");
    if (c.botAccessFlags) add("bots", "Bots Access", "Utilities");
    if (c.has(CART.JANITOR)) add("custodial", "Custodial Locator", "Utilities");
    if (c.radio) add("signaler", "Signaler System", "Utilities");
    if (c.has(CART.NEWSCASTER)) add("news", "Newscaster Access", "Utilities");
    if (c.has(CART.REAGENT_SCANNER)) add("scan3", `${p.scanmode === 3 ? "Disable" : "Enable"} Reagent Scanner`, "Utilities");
    if (c.has(CART.ENGINE)) add("scan4", `${p.scanmode === 4 ? "Disable" : "Enable"} Halogen Counter`, "Utilities");
    if (c.has(CART.ATMOS)) add("scan5", `${p.scanmode === 5 ? "Disable" : "Enable"} Gas Scanner`, "Utilities");
    if (c.has(CART.REMOTE_DOOR)) add("door", "Toggle Remote Door", "Utilities");
    if (c.virus) add("virus", `Send Virus (${c.charges} left)`, "Utilities");
  }
  add("atmos", "Atmospheric Scan", "Utilities");
  add("light", `${p.fon ? "Disable" : "Enable"} Flashlight`, "Utilities");
  return l;
}

// ---- program screens. rows are pre-escaped html + buttons, the client just draws them ----
interface Btn { label: string; act: string; params?: Record<string, unknown>; on?: boolean }
interface Row { text?: string; buttons?: Btn[]; input?: { key: string; placeholder: string } }
const sel = new WeakMap<Pda, number | null>();
const e = escapeHtml;
const where = (a: Atom) => `${e(a.getTurf()?.area?.name ?? "Unknown")} (${a.x}, ${a.y})`;

function screen(p: Pda, user: Mob): { title: string; rows: Row[] } | null {
  const c = cartOf(p);
  const s = sel.get(p) ?? null;
  const back: Row = { buttons: [{ label: "Back", act: "cartback" }] };
  switch (p.program) {
    case "manifest":
      return { title: "Crew Manifest", rows: [{ text: "Entries cannot be modified from this terminal.<br><br>" }, ...sortRecord(dataCore.general, "name").map((t) => ({ text: `${t.fields.name} - ${t.fields.rank}` }))] };
    case "status":
      return { title: "Station Status Display Interlink", rows: [
        { text: `Current mode: ${e(statusDisplays.mode)}` },
        { buttons: [{ label: "Clear", act: "setstatus", params: { mode: "blank" } }, { label: "Shuttle ETA", act: "setstatus", params: { mode: "shuttle" } }] },
        { input: { key: "msg1", placeholder: "line 1" } }, { input: { key: "msg2", placeholder: "line 2" } },
        { buttons: [{ label: "Message", act: "setstatus", params: { mode: "message", m1: "$msg1", m2: "$msg2" } }] },
        { buttons: [["default", "NT Logo"], ["redalert", "Red Alert"], ["lockdown", "Lockdown"], ["biohazard", "Biohazard"]].map(([pic, label]) => ({ label, act: "setstatus", params: { mode: "alert", pic } })) },
      ] };
    case "power": {
      const mons = [...world.instancesOf(PowerMonitor)].filter((a) => !a.stat && a.z === p.z);
      const m = s !== null ? mons.find((x) => x.id === s) : null;
      if (!m) return { title: "Power Monitors - Please select one", rows: mons.length ? mons.map((x) => ({ buttons: [{ label: `${x.getTurf()?.area?.name ?? x.name}`, act: "cartsel", params: { id: x.id } }] })) : [{ text: "No connection" }] };
      const d = m.uiData() as { connected: boolean; supply?: number; demand?: number; apcs?: { name: string; charge: number | null; load: number; equip: string; light: string; environ: string }[] };
      if (!d.connected) return { title: "Power Monitor", rows: [{ text: "No connection" }, back] };
      return { title: "Power Monitor", rows: [{ text: `Total power: ${d.supply} W<br>Total load: ${d.demand} W` },
        ...d.apcs!.map((a) => ({ text: `${e(a.name)}: ${a.charge === null ? "no cell" : a.charge + "%"} | ${a.load} W | Eq ${a.equip} / Lt ${a.light} / En ${a.environ}` })), back] };
    }
    case "medrec":
    case "secrec": {
      if (!c) return null;
      const med = p.program === "medrec";
      // The lists by id and name; picking one finds its records by id
      if (s === null) return { title: med ? "Medical Record List" : "Security Record List", rows: sortRecord(dataCore.general, "name").map((R) => ({ buttons: [{ label: `${R.fields.id}: ${R.fields.name}`, act: "cartrec", params: { target: R.fields.id } }] })) };
      const G = c.active1 && dataCore.general.includes(c.active1) ? c.active1.fields : null;
      let general = "<b>Record Lost!</b><br>";
      if (G) general = `Name: ${G.name} ID: ${G.id}<br>Gender: ${G.gender}<br>Age: ${G.age}<br>Rank: ${G.rank}<br>Fingerprint: ${G.fingerprint}<br>Physical Status: ${G.p_stat}<br>Mental Status: ${G.m_stat}<br>`;
      general += "<br>";
      let data = "<b>Record Lost!</b><br>";
      if (med) {
        const M = c.active2 && dataCore.medical.includes(c.active2) ? c.active2.fields : null;
        if (M) {
          data = `Blood Type: ${M.blood_type}<br><br>`;
          data += `Minor Disabilities: ${M.mi_dis}<br>Details: ${M.mi_dis_d}<br><br>`;
          data += `Major Disabilities: ${M.ma_dis}<br>Details: ${M.ma_dis_d}<br><br>`;
          data += `Allergies: ${M.alg}<br>Details: ${M.alg_d}<br><br>`;
          data += `Current Diseases: ${M.cdi}<br>Details: ${M.cdi_d}<br><br>`;
          data += `Important Notes: ${M.notes}<br>`;
        }
      } else {
        const S = c.active3 && dataCore.security.includes(c.active3) ? c.active3.fields : null;
        if (S) {
          const crimes = (list: typeof S.mi_crim) => `<table style="text-align:center;" border="1" cellspacing="0" width="100%"><tr><th>Crime</th><th>Details</th><th>Author</th><th>Time Added</th></tr>${(list ?? []).map((x) => `<tr><td>${x.crimeName}</td><td>${x.crimeDetails}</td><td>${x.author}</td><td>${x.time}</td></tr>`).join("")}</table>`;
          data = `Criminal Status: ${S.criminal}<br><BR>\nMinor Crimes:${crimes(S.mi_crim)}<BR>\nMajor Crimes:${crimes(S.ma_crim)}<BR>\nImportant Notes:<br>${S.notes}`;
        }
      }
      data += "<br>";
      return { title: med ? "Medical Record" : "Security Record", rows: [{ text: general }, { text: `<h4>${med ? "Medical Data" : "Security Data"}</h4>${data}` }, back] };
    }
    case "supply": {
      // quartermaster order records
      const supply = supplyShuttle();
      let location = "Location: ";
      if (supply?.mode === ShuttleMode.Call) location += `Moving to ${!isStationLevel(supply.z) ? "station" : "CentCom"} (${supply.timeLeft(600)} Mins)`;
      else location += `At ${supply && !isStationLevel(supply.z) ? "CentCom" : "station"}`;
      return { title: "Supply Record Interlink", rows: [
        { text: `<B>Supply shuttle</B><BR>${location}` },
        { text: `Current approved orders: <BR><ol>${cargo.shoppinglist.map((SO) => `<li>#${SO.id} - ${SO.pack.name} approved by ${SO.orderer} ${SO.reason ? `(${SO.reason})` : ""}</li>`).join("")}</ol>` },
        { text: `Current requests: <BR><ol>${cargo.requestlist.map((SO) => `<li>#${SO.id} - ${SO.pack.name} requested by ${SO.orderer}</li>`).join("")}</ol><font size="-3">Upgrade NOW to Space Parts & Space Vendors PLUS for full remote order control and inventory management.` },
      ] };
    }
    case "bots": {
      // bot_control(): only switched-on, remotely controllable bots of this cartridge's types on the same z-level
      if (!c) return null;
      const bots = [...botsList].filter((a) => !a.destroyed && a.on && a.z === p.getTurf()?.z && !a.remoteDisabled && (c.botAccessFlags & a.botType) !== 0);
      const b = s !== null ? [...botsList].find((x) => x.id === s && !x.destroyed) : null;
      if (!b) return { title: "Bots Interlink", rows: bots.length ? bots.map((x) => ({ text: `<b>${e(x.name)}</b> (${x.getMode()})`, buttons: [{ label: "Select", act: "cartsel", params: { id: x.id } }] })) : [{ text: "No bots found." }] };
      const rows: Row[] = [{ text: `<b>${e(b.name)}</b><br>Model: ${e(b.model)}<br>Location: ${e(b.getTurf()?.area.name ?? "")}<br>Mode: ${b.getMode()}` }];
      if (b.allowPai) {
        const pai = b.paicard?.pai;
        rows.push({ text: `pAI: ${pai ? e(pai.name) : "<i>none</i>"}`, buttons: pai && b.coreAllowed(user) ? [{ label: "Eject", act: "botcmd", params: { cmd: "ejectpai" } }] : [] });
      }
      if (b instanceof Mulebot) {
        // MULEbots take their commands with the receiver wire check
        const L = b.load;
        rows.push({ text: `Current Load: ${!L ? "<i>none</i>" : e(L.name)}`, buttons: L ? [{ label: "Unload", act: "mulecmd", params: { cmd: "unload" } }] : [] });
        rows.push({ text: `Destination: ${b.destination ? e(b.destination) : "<i>None</i>"}`, buttons: [{ label: "Set", act: "mulecmd", params: { cmd: "destination" } }] });
        rows.push({ text: `Set ID: ${e(b.suffix)}`, buttons: [{ label: "Modify", act: "mulecmd", params: { cmd: "setid" } }] });
        rows.push({ text: `Power: ${b.cell ? b.cell.percent() : 0}%<br>Home: ${!b.homeDestination ? "<i>none</i>" : e(b.homeDestination)}` });
        rows.push({ buttons: [{ label: "Delivery Reporting", act: "mulecmd", params: { cmd: "report" }, on: b.reportDelivery }, { label: "Auto Return Home", act: "mulecmd", params: { cmd: "autoret" }, on: b.autoReturn }, { label: "Auto Pickup Crate", act: "mulecmd", params: { cmd: "autopick" }, on: b.autoPickup }] });
        rows.push({ buttons: [{ label: "Stop", act: "mulecmd", params: { cmd: "stop" } }, { label: "Proceed", act: "mulecmd", params: { cmd: "go" } }, { label: "Return Home", act: "mulecmd", params: { cmd: "home" } }] });
      } else {
        rows.push({ buttons: [{ label: "Stop Patrol", act: "botcmd", params: { cmd: "patroloff" } }, { label: "Start Patrol", act: "botcmd", params: { cmd: "patrolon" } }, { label: "Summon Bot", act: "botcmd", params: { cmd: "summon" } }] });
        rows.push({ text: "Keep an ID inserted to upload access codes upon summoning." });
      }
      rows.push(back);
      return { title: "Bots Interlink", rows };
    }
    case "custodial": {
      const here = user.getTurf();
      const loc = (a: Atom) => (here && a.z === here.z ? `${where(a)}` : "Unknown");
      const find = (path: string) => [...world.atoms.values()].filter((a) => a.isType(path) && a.getTurf()?.z === p.z && !a.destroyed);
      const rows: Row[] = [];
      for (const [label, path] of [["Mops", "/obj/item/mop"], ["Mop Buckets", "/obj/structure/mopbucket"], ["Cleanbots", "/mob/living/simple_animal/bot/cleanbot"], ["Janitorial Carts", "/obj/structure/janitorialcart"]] as const) {
        const f = find(path);
        rows.push({ text: `<b>${label}:</b>${f.length ? f.map((a) => `<br>${loc(a)}${a.isType("/obj/item/mop") || a.isType("/obj/structure/mopbucket") ? ` - ${(a as Atom & { reagents?: { totalVolume: number } }).reagents?.totalVolume ? "Wet" : "Dry"}` : ""}`).join("") : "<br>None"}` });
      }
      return { title: "Persistent Custodial Object Locator", rows };
    }
    case "signaler": {
      const r = c?.radio;
      if (!r) return null;
      return { title: "Remote Signaling System", rows: [
        { text: `Frequency: ${(r.frequency / 10).toFixed(1)}`, buttons: [-10, -2, 2, 10].map((d) => ({ label: `${d > 0 ? "+" : "-"}${Math.abs(d) / 10}`, act: "sigfreq", params: { d } })) },
        { text: `Code: ${r.code}`, buttons: [-5, -1, 1, 5].map((d) => ({ label: `${d > 0 ? "+" : ""}${d}`, act: "sigcode", params: { d } })) },
        { buttons: [{ label: "Send Signal", act: "sigsend" }] },
      ] };
    }
    case "news":
      return { title: "Newscaster Access", rows: newsNetwork.channels.length ? newsNetwork.channels.flatMap((ch) => [{ text: `<b>${ch.channelName}</b> by ${e(ch.returnAuthor(-1))}${ch.censored ? " <i>(D-Notice)</i>" : ""}` },
        ...(ch.censored ? [] : ch.messages.slice(-3).map((m) => ({ text: `- ${m.returnBody(-1)} <i>(${e(m.returnAuthor(-1))}, ${m.timeStamp})</i>` })))]) : [{ text: "No feed channels found active." }] };
    case "atmos": {
      const air = airOf(user.getTurf());
      if (!air) return { title: "Atmospheric Readings", rows: [{ text: "Unable to obtain a reading." }] };
      return { title: "Atmospheric Readings", rows: air.describe().map((l) => ({ text: e(l.replace(/<[^>]*>/g, "")) })) };
    }
    case "virus": {
      if (!c?.virus) return null;
      const pdas = [...world.instancesOf(Pda)].filter((a) => !!a.owner && !a.hidden && a !== p);
      return { title: `${c.charges} viral files left.`, rows: pdas.map((t) => ({ text: e(`${t.owner} (${t.ownjob})`), buttons: [{ label: "*Send Virus*", act: "virussend", params: { ref: t.id } }] })) };
    }
  }
  return null;
}

world.events.on("pdaData", (p: Pda, user: Mob, out: Record<string, unknown>) => {
  const c = cartOf(p);
  out.cart = c ? { name: c.name } : null;
  out.programs = programs(p);
  out.screen = screen(p, user);
});

// ---- what the buttons do ----
let lastHonk = 0;
world.events.on("pdaAct", (p: Pda, user: Mob, action: string, params: Record<string, unknown>, out: { handled: boolean; changed: boolean }) => {
  // honk.exe: the gift that keeps on giving
  if (p.honkamt > 0 && prob(60)) {
    p.honkamt--;
    p.playSound("sound/items/bikehorn.ogg", 30, true);
  }
  const c = cartOf(p);
  const done = (changed = true) => ((out.handled = true), (out.changed = changed));
  switch (action) {
    case "ejectcart":
      if (!c) return done(false);
      p.cartridge = null;
      c.forceMove(user.getTurf());
      user.putInHands(c);
      p.program = "";
      p.scanmode = 0;
      return done();
    case "prog": {
      const id = String(params.id ?? "");
      if (!id) return (p.program = ""), sel.set(p, null), done();
      if (!programs(p).some((x) => x.id === id)) return done(false);
      sel.set(p, null);
      if (id === "honk" || id === "trombone") {
        if (Date.now() - lastHonk < 2000) return done(false);
        lastHonk = Date.now();
        p.playSound(id === "honk" ? "sound/items/bikehorn.ogg" : "sound/misc/sadtrombone.ogg", 50, true);
        return done(false);
      }
      if (id.startsWith("scan")) {
        const m = Number(id.slice(4));
        p.scanmode = p.scanmode === m ? 0 : m;
        return done();
      }
      if (id === "light") {
        p.fon = !p.fon;
        p.lightRange = p.fon ? 2 : 0;
        return done();
      }
      if (id === "door") {
        if (!c) return done(false);
        for (const a of [...world.instancesOf(PodDoor)]) if (a.mapId !== null && String(a.mapId) === c.remoteDoorId) void (a.density ? a.open() : a.close());
        log(LogCategory.Game, `${user.ckey} toggled remote doors ${c.remoteDoorId} with a pda`);
        return done(false);
      }
      p.program = id;
      return done();
    }
    case "cartback":
      if (sel.get(p) !== null && sel.get(p) !== undefined) sel.set(p, null);
      else p.program = "";
      return done();
    case "cartsel":
      sel.set(p, Number(params.id));
      return done();
    case "cartrec": {
      // Topic's "Medical Records" and "Security Records": the general record and its partner by id; without the
      // partner the general one is dropped too
      if (!c || (p.program !== "medrec" && p.program !== "secrec")) return done(false);
      const target = String(params.target ?? "");
      c.active1 = findRecord("id", target, dataCore.general);
      if (p.program === "medrec") {
        if (c.active1) c.active2 = findRecord("id", target, dataCore.medical);
        if (!c.active2) c.active1 = null;
      } else {
        if (c.active1) c.active3 = findRecord("id", target, dataCore.security);
        if (!c.active3) c.active1 = null;
      }
      sel.set(p, 1);
      return done();
    }
    case "setstatus": {
      if (!c?.has(CART.STATUS_DISPLAY)) return done(false);
      const mode = String(params.mode);
      if (mode === "blank" || mode === "shuttle") statusDisplays.mode = mode;
      else if (mode === "message") {
        statusDisplays.mode = "message";
        statusDisplays.message1 = String(params.m1 ?? "").replace(/[<>]/g, "").slice(0, 40);
        statusDisplays.message2 = String(params.m2 ?? "").replace(/[<>]/g, "").slice(0, 40);
      } else if (mode === "alert") {
        statusDisplays.mode = "alert";
        statusDisplays.picture = String(params.pic ?? "default").replace(/[^a-z]/g, "");
      }
      return done();
    }
    case "sigfreq":
      if (c?.radio) c.radio.setFrequency(c.radio.frequency + Number(params.d || 0));
      return done();
    case "sigcode":
      if (c?.radio) c.radio.code = Math.max(1, Math.min(100, c.radio.code + Math.round(Number(params.d || 0))));
      return done();
    case "sigsend":
      if (c?.radio) {
        c.radio.signal(user);
        p.audibleMessage("*beep* *beep* *beep*", 1);
      }
      return done(false);
    case "botcmd": {
      // Commands forwarded to the bot; a summons carries the PDA's access
      const b = world.get(Number(sel.get(p)));
      if (!c || !(b instanceof Bot) || !(c.botAccessFlags & b.botType)) return done(false);
      const cmd = String(params.cmd);
      if (cmd === "summon") b.botControl("summon", user, [...(p.idCard?.access ?? [])]);
      else b.botControl(cmd, user);
      return done();
    }
    case "mulecmd": {
      // MULEbots need different arguments, as they go through the receiver wire
      const b = world.get(Number(sel.get(p)));
      if (!c || !(b instanceof Mulebot) || !(c.botAccessFlags & b.botType)) return done(false);
      void b.botControl(String(params.cmd), user, [], true);
      updateUIs(b);
      return done();
    }
    case "virussend": {
      const t = world.get(Number(params.ref));
      if (!c?.virus) return done(false);
      if (c.charges <= 0) return user.toChat("<span class='notice'>Out of charges.</span>"), done(false);
      if (!(t instanceof Pda) || t.hidden) return user.toChat("PDA not found."), done(false);
      sendVirus(c, t, user);
      return done();
    }
  }
});

function sendVirus(c: Cartridge, t: Pda, user: Mob) {
  c.charges--;
  if (c.isType("/obj/item/cartridge/virus/clown")) {
    t.honkamt = rand(15, 20);
    user.toChat("<span class='notice'>Virus Sent!</span>");
  } else if (c.isType("/obj/item/cartridge/virus/mime")) {
    t.silent = true;
    t.ttone = "silence";
    user.toChat("<span class='notice'>Virus Sent!</span>");
  } else if (c.isType("/obj/item/cartridge/virus/syndicate")) {
    // detomatix. Fancier carts are harder to crack
    const tc = cartOf(t);
    let difficulty = 0;
    if (tc) {
      const bits = tc.cartAccess & (CART.MEDICAL | CART.SECURITY | CART.ENGINE | CART.CLOWN | CART.JANITOR | CART.MANIFEST);
      for (let x = bits; x; x &= x - 1) difficulty++;
      difficulty += tc.has(CART.MANIFEST) ? 1 : 2;
    }
    if (t.blocksDetonation() || prob(difficulty * 15)) return user.toChat(`<span class='danger'>An error flashes on your ${escapeHtml(c.name)}.</span>`);
    log(LogCategory.Attack, `${user.ckey} triggered a PDA explosion on ${t.owner} (${t.name})`);
    user.toChat("<span class='notice'>Success!</span>");
    explodePda(t);
  } else if (c.isType("/obj/item/cartridge/virus/frame")) {
    const lockCode = `${rand(100, 999)} ${pick(stringsFile("phonetic_alphabet.txt"))}`;
    user.toChat(`<span class='notice'>Virus Sent!  The unlock code to the target is: ${escapeHtml(lockCode)}</span>`);
    let hiddenUplink = uplinkOf(t);
    if (!hiddenUplink) {
      hiddenUplink = addUplink(t);
      hiddenUplink.unlockCode = lockCode;
    }
    // Temporarily hide the PDA's own crystals, so they can't be stolen
    else hiddenUplink.hiddenCrystals += hiddenUplink.telecrystals;
    hiddenUplink.telecrystals = c.telecrystals;
    c.telecrystals = 0;
    hiddenUplink.active = true;
    log(LogCategory.Game, `${user.ckey} framed ${t.owner}'s PDA with an uplink`);
  }
}

export function explodePda(p: Pda) {
  const t = p.getTurf();
  const holder = p.holder;
  if (holder) holder.toChat(`<span class='userdanger'>Your ${escapeHtml(p.name)} explodes!</span>`);
  else p.visibleMessage(`<span class='danger'>${escapeHtml(p.name)} explodes!</span>`);
  const syndie = cartOf(p)?.isType("/obj/item/cartridge/virus/syndicate");
  p.qdel();
  if (t) explosion(t, -1, syndie ? 1 : -1, syndie ? 3 : 2, syndie ? 4 : 3);
}

// ---- scanning stuff by clicking it with the pda (original pda afterattack scanmodes) ----
world.events.on("pdaAfterAttack", (p: Pda, target: Atom, user: Mob) => {
  switch (p.scanmode) {
    case 1:
      if (target instanceof Living) healthScan(user, target);
      break;
    case 3: {
      const r = (target as Atom & { reagents?: { list: { path: string; volume: number }[] } }).reagents;
      if (!r) return;
      if (!r.list.length) return user.toChat(`<span class='notice'>No active chemical agents found in ${escapeHtml(target.name)}.</span>`);
      user.toChat(`<span class='notice'>${r.list.length} chemical agent${r.list.length > 1 ? "s" : ""} found.</span>`);
      for (const x of r.list) user.toChat(`<span class='notice'>\t ${escapeHtml(REAGENTS.get(x.path)?.name ?? x.path)}: ${Math.round(x.volume * 10) / 10}u</span>`);
      break;
    }
    case 4:
      if (target instanceof Living) {
        user.visibleMessage(`${escapeHtml(user.name)} analyzes ${escapeHtml(target.name)}'s radiation levels!`, `<span class='notice'>You analyze ${escapeHtml(target.name)}'s radiation levels!</span>`);
        const rad = Number((target as Living & { radiation?: number }).radiation ?? 0);
        user.toChat(rad ? `<span class='notice'>Radiation Level: ${rad}%</span>` : "<span class='notice'>No radiation detected.</span>");
      }
      break;
    case 5: {
      const air = (target as Atom & { air?: unknown }).air instanceof GasMixture ? (target as Atom & { air: GasMixture }).air : target.isTurf() ? airOf(target) : null;
      if (air) user.toChat(`<span class='notice'><b>Results of analysis of ${escapeHtml(target.name)}:</b><br>${air.describe().join("<br>")}</span>`);
      break;
    }
  }
});

registerType("/obj/item/cartridge", Cartridge);
