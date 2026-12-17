#!/usr/bin/env python3
"""Build a .env.local for this machine by asking questions.

The committed .env lists every setting with its default. .env.local (never committed) holds this machine's
overrides and secrets. This asks for the ones a new server needs, keeps what an existing .env.local already says
as the defaults, generates the secrets it can, and writes only what differs from .env.

    python3 tools/setup_env.py              # writes .env.local at the top of the repository
    python3 tools/setup_env.py -o FILE      # writes FILE instead
    python3 tools/setup_env.py --set PORT=13130 --set PUBLIC_URL=https://ss13.example.org
                                            # these are answered already: they aren't asked
    python3 tools/setup_env.py --stdin      # asks nothing: takes KEY=value lines (passwords, from another script)

Press Enter to keep the value shown in [brackets]. Python 3, standard library only.
"""
import argparse
import getpass
import os
import re
import secrets
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREFIX = "VMSTATION_"
RANKS = ("mentor", "moderator", "admin", "developer", "superadmin", "gamemaster")
MAPS = ("BoxStation", "MetaStation", "Deltastation", "PubbyStation", "MiniStation", "Donutstation")
LINE = re.compile(r"^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$")


def read_env(path):
    """KEY=value pairs of an env file, quotes taken off"""
    out = {}
    if not os.path.exists(path):
        return out
    with open(path, encoding="utf-8") as f:
        for raw in f:
            if raw.lstrip().startswith("#"):
                continue
            m = LINE.match(raw)
            if not m:
                continue
            value = m.group(2)
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'`":
                value = value[1:-1]
            out[m.group(1)] = value
    return out


def quote(value):
    """How a value is written: bare when it's plain, else in a quote it doesn't hold. Node's reader has no escapes"""
    if value == "" or re.fullmatch(r"[A-Za-z0-9_./:@,\-]+", value):
        return value
    for mark in "'\"`":
        if mark not in value:
            return mark + value + mark
    sys.exit("Nothing was written: a value can't hold all of ', \" and `.")


class Questionnaire:
    def __init__(self, base, current, given):
        self.base = base  # .env: the defaults
        self.current = current  # the existing .env.local: this machine's answers so far
        self.given = given  # answered on the command line
        self.answers = {PREFIX + key: value for key, value in given.items()}

    def default(self, key, fallback=""):
        key = PREFIX + key
        return self.answers.get(key, self.current.get(key, self.base.get(key, fallback)))

    def set(self, key, value):
        self.answers[PREFIX + key] = value

    def ask(self, key, question, fallback="", secret=False, check=None, optional=False):
        """optional: the answer may be nothing, which takes a - once there is a value for Enter to keep"""
        shown = self.default(key, fallback)
        if key in self.given:
            return shown
        while True:
            if secret:
                hint = " [keep the current one]" if shown else ""
                value = getpass.getpass(f"{question}{hint}: ")
            else:
                none = ", - for none" if optional else ""
                hint = f" [{shown}{none}]" if shown else ""
                value = input(f"{question}{hint}: ").strip()
                if optional and value == "-":
                    self.set(key, "")
                    return ""
            if not value:
                value = shown
            if check and value and not check(value):
                print("  That doesn't look right. Try again.")
                continue
            self.set(key, value)
            return value

    def yes(self, question, default):
        hint = "Y/n" if default else "y/N"
        while True:
            value = input(f"{question} [{hint}]: ").strip().lower()
            if not value:
                return default
            if value in ("y", "yes"):
                return True
            if value in ("n", "no"):
                return False

    def choose(self, key, question, options, fallback=""):
        shown = self.default(key, fallback)
        if key in self.given:
            return shown
        print(question)
        for i, option in enumerate(options, 1):
            print(f"  {i}. {option}")
        while True:
            value = input(f"Number or name{f' [{shown}]' if shown else ''}: ").strip()
            if not value:
                value = shown
            if value.isdigit() and 1 <= int(value) <= len(options):
                value = options[int(value) - 1]
            if value in options or value == "":
                self.set(key, value)
                return value
            print("  Pick one of the numbers.")


def yes_no(question):
    return input(f"{question} [y/N]: ").strip().lower() in ("y", "yes")


def section(title):
    print()
    print(f"---- {title} ----")


def is_url(v):
    return bool(re.match(r"^https?://", v))


def digits(v):
    return v.isdigit()


def is_email(v):
    return bool(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v))


def is_host(v):
    return bool(re.fullmatch(r"([A-Za-z0-9-]+\.)+[A-Za-z0-9-]+", v))


def is_share(v):
    """Above 0, and 1 at most"""
    return bool(re.fullmatch(r"[0-9]*\.?[0-9]+", v)) and 0 < float(v) <= 1


def is_hours(v):
    return bool(re.fullmatch(r"[0-9]*\.?[0-9]+", v)) and float(v) > 0


def vpn_detection(q):
    section("VPN detection")
    print("The admins can be told when somebody connects over what is likely a proxy or a VPN. Nobody is turned away for it.")
    print("It asks getipintel.net, which gets the IP address of everybody who connects, and an email address of yours")
    print("that it can write to. Tell your players, if the law where you live asks for it.")
    on = bool(q.default("IPINTEL_EMAIL"))
    if "IPINTEL_EMAIL" not in q.given:
        on = q.yes("Turn VPN detection on?", on)
    if not on:
        q.set("IPINTEL_EMAIL", "")
        return
    while not q.ask("IPINTEL_EMAIL", "Your email address, for getipintel.net", check=is_email):
        print("  It doesn't work without one.")
    q.ask("IPINTEL_RATING_BAD", "How sure must it be before the admins are told? (above 0, up to 1; 0.9 is 90%)", check=is_share)
    print("An answer is kept for a while, as the free service gives 500 a day.")
    q.ask("IPINTEL_SAVE_GOOD", "Hours to keep the answer for an ordinary address", check=is_hours)
    q.ask("IPINTEL_SAVE_BAD", "Hours to keep the answer for a likely VPN", check=is_hours)
    q.ask("IPINTEL_DOMAIN", "The service's host name (another one only if you pay them for more answers)", check=is_host)


def run(q):
    section("The server")
    q.ask("SERVER_NAME", "Server name, shown on the sign-in page")
    port = q.ask("PORT", "Port the game listens on", check=digits)
    public = q.default("PUBLIC_URL")
    if not public or public.startswith("http://localhost"):
        public = f"http://localhost:{port}"
        q.set("PUBLIC_URL", public)
    q.ask("PUBLIC_URL", "The address players open (https://your.domain behind Cloudflare or a proxy)", check=is_url)
    if "TRUST_PROXY" not in q.given:
        front = q.choose("TRUST_PROXY", "What is in front of the server?", ["nothing", "cloudflare", "proxy"], q.default("TRUST_PROXY") or "nothing")
        q.set("TRUST_PROXY", "" if front == "nothing" else front)
    if q.yes("Always load one station map?", bool(q.default("MAP"))):
        q.choose("MAP", "Which station?", list(MAPS), "BoxStation")
    else:
        q.set("MAP", "")

    section("Discord sign-in")
    print("Make an application at https://discord.com/developers/applications, and under OAuth2 add")
    print(f"  {q.default('PUBLIC_URL').rstrip('/')}/auth/discord/callback")
    print("as a redirect.")
    q.ask("DISCORD_CLIENT_ID", "The application's client id", check=digits)
    q.ask("DISCORD_CLIENT_SECRET", "The application's client secret", secret=True)
    if q.yes("Only let members of your Discord server play?", bool(q.default("DISCORD_GUILD"))):
        print("  Turn on Developer Mode in Discord (Settings > Advanced), then right-click your server > Copy Server ID.")
        q.ask("DISCORD_GUILD", "The Discord server's id", check=digits)
        q.ask("DISCORD_GUILD_INVITE", "Its invite link, shown on the sign-in page (empty for none)", check=is_url, optional=True)
        if q.yes("Must they also have a role?", bool(q.default("DISCORD_GUILD_ROLE"))):
            print("  Server Settings > Roles, right-click the role > Copy Role ID.")
            q.ask("DISCORD_GUILD_ROLE", "The role's id", check=digits)
        else:
            q.set("DISCORD_GUILD_ROLE", "")
    else:
        for key in ("DISCORD_GUILD", "DISCORD_GUILD_INVITE", "DISCORD_GUILD_ROLE"):
            q.set(key, "")
    session = q.default("SESSION_SECRET")
    if not session or session.startswith("change-me") or len(session) < 32:
        q.set("SESSION_SECRET", secrets.token_urlsafe(48))
        print("A new session secret was generated.")

    vpn_detection(q)

    section("Second accounts")
    print("The admins are told, with names, when an account shares its browser or its address with another.")
    if "ANNOUNCE_ALTS" not in q.given:
        announce = q.yes("Tell the players too, without names?", q.default("ANNOUNCE_ALTS") == "true")
        q.set("ANNOUNCE_ALTS", "true" if announce else "false")

    section("Admins")
    admins = [a for a in q.default("ADMINS").split(",") if a.strip()]
    if admins and all(a.startswith("spessman") for a in admins):
        admins = []  # the .env placeholders
    print("Admins are Discord user ids with a rank: " + ", ".join(RANKS) + ".")
    print("  To copy an id: Discord's Settings > Advanced > Developer Mode, then right-click the person > Copy User ID.")
    print("  An exact username also works, but usernames can change hands and ids can't.")
    if admins:
        print("Now: " + ", ".join(admins))
    if not admins or q.yes("Change the admins?", False):
        admins = []
        while True:
            name = input("Discord user id of an admin (empty when done): ").strip().lower()
            if not name:
                break
            if not name.isdigit() and not yes_no(f"  '{name}' is not an id. Use it as a Discord username anyway?"):
                continue
            rank = ""
            while rank not in RANKS:
                rank = input(f"  {name}'s rank [gamemaster]: ").strip().lower() or "gamemaster"
            admins.append(f"{name}:{rank}")
    q.set("ADMINS", ",".join(admins))

    if "DB_ENABLED" not in q.given:
        section("Database")
        print("Without MariaDB, bans, playtime and polls are kept in json files and everything else still works.")
        if q.yes("Use a MariaDB database?", q.default("DB_ENABLED") == "true"):
            q.set("DB_ENABLED", "true")
            q.ask("DB_HOST", "Host")
            q.ask("DB_PORT", "Port", check=digits)
            q.ask("DB_NAME", "Database name")
            q.ask("DB_USER", "User")
            q.ask("DB_PASSWORD", "Password", secret=True)
            print("  build/setup-db.sh makes the database and its user and imports the schema.")
        else:
            q.set("DB_ENABLED", "false")

    section("Old rounds")
    print("Every round leaves a folder of logs and, with a database, records of its deaths, statistics and connections.")
    print("0 keeps them for good. With a number of days and of rounds, whatever is past either is deleted.")
    print("Bans, notes, characters and playtime are always kept.")
    q.ask("LOG_RETENTION_DAYS", "Logs: days to keep", check=digits)
    q.ask("LOG_RETENTION_ROUNDS", "Logs: rounds to keep", check=digits)
    q.ask("DB_RETENTION_DAYS", "Database: days to keep", check=digits)
    q.ask("DB_RETENTION_ROUNDS", "Database: rounds to keep", check=digits)

    section("Links")
    q.ask("LINK_DISCORD", "Discord invite for the link bar (empty to hide the button)", check=is_url, optional=True)
    q.ask("LINK_RULES", "Rules page")
    q.ask("LINK_WIKI", "Wiki")
    q.ask("XMR_WALLET", "Monero address for donations, linked on the sign-in page (empty for none)", optional=True)

    section("Allied servers")
    if q.yes("Will other servers message this one through the communications console?", bool(q.default("COMMS_KEY"))):
        if not q.default("COMMS_KEY"):
            q.set("COMMS_KEY", secrets.token_urlsafe(24))
            print("A comms key was generated. Give it to the allied servers.")
        q.ask("CROSS_SERVER", "Allied servers, as Name=http://address/topic pairs, comma separated")


def write(path, q, base):
    # Everything this machine says: earlier answers kept, new ones on top, and only what differs from .env
    merged = dict(q.current)
    merged.update(q.answers)
    lines = [
        "# This machine's settings and secrets (tools/setup_env.py). Never commit this file.",
        "# Every setting and its default is in .env.",
    ]
    for key, value in merged.items():
        if base.get(key) == value and key not in q.current:
            continue
        lines.append(f"{key}={quote(value)}")
    if os.path.exists(path):
        shutil.copyfile(path, path + ".bak")
        os.chmod(path + ".bak", 0o600)
        print(f"The old file is kept as {path}.bak")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    os.chmod(path, 0o600)
    print(f"Wrote {path} ({len(lines) - 2} settings).")


def pair(text):
    """A KEY=value argument or line, the VMSTATION_ in front of the key optional"""
    key, eq, value = text.partition("=")
    key = key.strip().removeprefix(PREFIX)
    if not eq or not re.fullmatch(r"[A-Z0-9_]+", key):
        raise argparse.ArgumentTypeError("expected KEY=value")
    return key, value


def main():
    parser = argparse.ArgumentParser(description="Build a .env.local by answering questions.")
    parser.add_argument("-o", "--output", default=os.path.join(ROOT, ".env.local"), help="the file to write (default: .env.local)")
    parser.add_argument("--set", action="append", default=[], type=pair, metavar="KEY=VALUE", help="a setting that is decided already, and not asked about")
    parser.add_argument("--stdin", action="store_true", help="ask nothing, and take KEY=value lines from standard input")
    args = parser.parse_args()
    base = read_env(os.path.join(ROOT, ".env"))
    if not base:
        sys.exit("No .env at the top of the repository: run this from a checkout of vmstation.")
    given = dict(args.set)
    if args.stdin:
        try:
            given.update(pair(line.rstrip("\n")) for line in sys.stdin if line.strip())
        except argparse.ArgumentTypeError as e:
            sys.exit(f"Nothing was written: {e}.")
        write(args.output, Questionnaire(base, read_env(args.output), given), base)
        return
    q = Questionnaire(base, read_env(args.output), given)
    print("Setting up /vm/station. Press Enter to keep the value in [brackets]; Ctrl+C quits without writing.")
    try:
        run(q)
    except (KeyboardInterrupt, EOFError):
        print("\nStopped. Nothing was written.")
        sys.exit(1)
    print()
    write(args.output, q, base)
    if not given:
        print("Start the server with build/run.sh, or sudo build/install/install-service.sh to run it as a service.")


if __name__ == "__main__":
    main()
