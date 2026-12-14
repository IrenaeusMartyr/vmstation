// vmstation: only members of one Discord server (VMSTATION_DISCORD_GUILD), and optionally only those with a role
// (VMSTATION_DISCORD_GUILD_ROLE), may sign in and play. Membership is read at sign-in through the guilds.members.read
// scope and stamped on the session; a session older than a day goes back through Discord to be checked again, so
// someone who leaves the server or loses the role is out within a day
import { settings } from "../config";
import type { Session } from "./session";

const DISCORD_API = "https://discord.com/api";
/** How long a membership check holds before the player is sent back through Discord */
export const GUILD_RECHECK_MS = 24 * 3600 * 1000;

/** Is the gate on? */
export function guildGateOn(): boolean {
  return !!settings.auth.discord.guild.id;
}

/** What the session's stamp must say: the server and role it was checked against, so changing either asks again */
function gateKey(): string {
  const { id, role } = settings.auth.discord.guild;
  return `${id}:${role}`;
}

/** The OAuth scopes to ask for */
export function discordScopes(): string {
  return guildGateOn() ? "identify guilds.members.read" : "identify";
}

/** The refusal shown on the sign-in page */
export function guildRefusal(missingRole: boolean): string {
  const { invite } = settings.auth.discord.guild;
  if (missingRole) return "You need the required role in our Discord server to play here.";
  return invite ? "Only members of our Discord server can play here. Join it with the invite link below, then sign in again." : "Only members of our Discord server can play here.";
}

export const enum GuildCheck {
  Member,
  NotMember,
  MissingRole,
}

/** GET /users/@me/guilds/{guild}/member: 404 when not a member, else their roles */
export async function checkGuildMembership(tokenType: string, accessToken: string): Promise<GuildCheck> {
  const { id, role } = settings.auth.discord.guild;
  const res = await fetch(`${DISCORD_API}/users/@me/guilds/${encodeURIComponent(id)}/member`, { headers: { Authorization: `${tokenType} ${accessToken}` } });
  if (res.status === 404) return GuildCheck.NotMember;
  if (!res.ok) throw new Error(`guild member ${res.status}`);
  const member = (await res.json()) as { roles?: string[] };
  if (role && !(member.roles ?? []).includes(role)) return GuildCheck.MissingRole;
  return GuildCheck.Member;
}

/** Stamp a session that passed the check */
export function stampGuild(s: Session): Session {
  return guildGateOn() ? { ...s, guild: gateKey(), guildCheckedAt: Date.now() } : s;
}

/** May this session play? Dev logins (testing servers) don't come through Discord and always may */
export function sessionPassesGuild(s: Session): boolean {
  if (!guildGateOn() || s.discordId.startsWith("dev:")) return true;
  return s.guild === gateKey() && !!s.guildCheckedAt && Date.now() - s.guildCheckedAt < GUILD_RECHECK_MS;
}
