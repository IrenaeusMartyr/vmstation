// ipintel.dm: asks getipintel.net how likely a connecting address is to be a proxy or a VPN, and tells the admins.
// Off until the server's owner gives it a contact address (IPINTEL_EMAIL), as the service asks for one
import net from "node:net";
import { settings } from "../config";
import { db } from "../database/db";
import { escapeHtml } from "../engine/atom";
import { keyName } from "../game/investigate";
import { messageAdminsHtml } from "../game/announce";
import { log, LogCategory } from "../log";
import type { Player } from "../net/player";

const HOUR_MS = 3_600_000;
const RETRY_AFTER_MS = 2_500;
const ANSWER_WITHIN_MS = 10_000;
/** Each error in a row puts the checks off for this much longer */
const THROTTLE_MS = 120_000;

interface Intel {
  /** 0 to 1, how likely it's a proxy */
  intel: number;
  at: number;
}

/** SSipintel */
const cache = new Map<string, Intel>();
let throttledUntil = 0;
let errors = 0;

/** A rating that is good enough is remembered for longer than a bad one: addresses change hands */
const stillValid = ({ intel, at }: Intel) => {
  const { ratingBad, saveGoodHours, saveBadHours } = settings.auth.ipintel;
  return Date.now() < at + (intel < ratingBad ? saveGoodHours : saveBadHours) * HOUR_MS;
};

/** Addresses that only mean something on this machine or its own network */
const local = new net.BlockList();
for (const [address, bits] of [["10.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) local.addSubnet(address, bits, "ipv4");
local.addAddress("::1", "ipv6");
local.addSubnet("fc00::", 7, "ipv6");
local.addSubnet("fe80::", 10, "ipv6");

const report = (text: string) => log(LogCategory.Game, `IPINTEL: ${text}`);

/** ip_intel_query(): the rating, or null when there's none to be had */
async function ask(ip: string, retried = false): Promise<number | null> {
  if (Date.now() < throttledUntil) return null;
  const { domain, email } = settings.auth.ipintel;
  const url = new URL(`https://${domain}/check.php`);
  url.search = new URLSearchParams({ ip, contact: email, format: "json", flags: "f" }).toString();
  let problem: string;
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    if (answer.status === 429) return giveUp("Error #429: We have exceeded the rate limit.");
    if (answer.ok) {
      const said = (await answer.json()) as { status?: string; result?: string };
      const intel = Number(said.result);
      if (said.status === "success" && said.result && intel >= 0) {
        errors = 0;
        return intel;
      }
      problem = said.status === "success" ? `Bad intel from server: ${said.result}.` : `Bad response from server: ${said.status}.`;
    } else problem = `Unknown status code: ${answer.status}.`;
  } catch {
    problem = "Unable to connect to API.";
  }
  if (retried) return giveUp(problem);
  report(`${problem} Trying again.`);
  await new Promise((done) => setTimeout(done, RETRY_AFTER_MS).unref());
  return ask(ip, true);
}

/** ipintel_handle_error() */
function giveUp(problem: string): null {
  errors++;
  throttledUntil = Date.now() + THROTTLE_MS * errors;
  report(`${problem} No more checks for ${(THROTTLE_MS * errors) / 60_000} minutes.`);
  return null;
}

/** get_ip_intel(): from memory, then the database, then the service */
export async function getIpIntel(ip: string): Promise<number | null> {
  const kind = net.isIP(ip);
  if (!settings.auth.ipintel.email || !kind || local.check(ip, kind === 4 ? "ipv4" : "ipv6")) return null;
  const known = cache.get(ip) ?? (await db.ipIntel(ip));
  if (known && stillValid(known)) {
    cache.set(ip, known);
    return known.intel;
  }
  const intel = await ask(ip);
  if (intel === null) return null;
  cache.set(ip, { intel, at: Date.now() });
  await db.saveIpIntel(ip, intel);
  return intel;
}

/** check_ip_intel(): nobody waits for it, so the join goes on meanwhile */
export async function checkIpIntel(p: Player): Promise<void> {
  const intel = await getIpIntel(p.ip);
  if (intel === null || intel < settings.auth.ipintel.ratingBad) return;
  messageAdminsHtml(`Proxy Detection: ${escapeHtml(p.mob ? keyName(p.mob) : p.key)} IP intel rated ${Math.round(intel * 100)}% likely to be a Proxy/VPN.`);
}
