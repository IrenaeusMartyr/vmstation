// Only a Discord server's members (with a role, if set) may play (auth/discord_guild.ts)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("discord guild gate", async () => {
  const { settings } = await import("../src/config");
  const G = await import("../src/auth/discord_guild");
  const guild = settings.auth.discord.guild;
  const session = { discordId: "123", userkey: "someone", name: "Someone", avatar: null };

  // off: anyone, and only the identify scope
  guild.id = "";
  assert.ok(G.sessionPassesGuild(session));
  assert.equal(G.discordScopes(), "identify");

  guild.id = "999";
  guild.role = "";
  assert.equal(G.discordScopes(), "identify guilds.members.read");
  assert.ok(!G.sessionPassesGuild(session), "an unchecked session is sent back through Discord");
  assert.ok(G.sessionPassesGuild({ ...session, discordId: "dev:tester" }), "dev logins don't come through Discord");
  const stamped = G.stampGuild(session);
  assert.ok(G.sessionPassesGuild(stamped));
  assert.ok(!G.sessionPassesGuild({ ...stamped, guildCheckedAt: Date.now() - G.GUILD_RECHECK_MS - 1 }), "checked again after a day");
  guild.role = "55";
  assert.ok(!G.sessionPassesGuild(stamped), "a new role requirement asks again");

  // the member endpoint: 404 not a member, else the roles decide
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  let reply: { status: number; body?: unknown } = { status: 404 };
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.body } as Response;
  }) as typeof fetch;
  try {
    assert.equal(await G.checkGuildMembership("Bearer", "tok"), G.GuildCheck.NotMember);
    assert.equal(asked[0], "https://discord.com/api/users/@me/guilds/999/member");
    reply = { status: 200, body: { roles: ["1", "2"] } };
    assert.equal(await G.checkGuildMembership("Bearer", "tok"), G.GuildCheck.MissingRole);
    reply = { status: 200, body: { roles: ["1", "55"] } };
    assert.equal(await G.checkGuildMembership("Bearer", "tok"), G.GuildCheck.Member);
    guild.role = "";
    reply = { status: 200, body: { roles: [] } };
    assert.equal(await G.checkGuildMembership("Bearer", "tok"), G.GuildCheck.Member);
    reply = { status: 500 };
    await assert.rejects(G.checkGuildMembership("Bearer", "tok"));
  } finally {
    globalThis.fetch = realFetch;
    guild.id = "";
    guild.role = "";
  }
});
