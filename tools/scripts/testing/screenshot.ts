// opens the game in headless chromium, dev-logs in, latejoins as an assistant, walks a bit and screenshots.
// usage: npx tsx tools/scripts/testing/screenshot.ts <out.png> [name]
import puppeteer from "puppeteer-core";

const base = process.env.VMSTATION_URL ?? "http://localhost:13131";
const out = process.argv[2] ?? "shot.png";
const name = process.argv[3] ?? "shotty";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? "/usr/bin/chromium", headless: true, args: ["--no-sandbox", "--use-gl=swiftshader", "--window-size=1400,850"] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 850 });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("response", (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
await page.goto(`${base}/signin`);
await page.evaluate(async (n) => { await fetch("/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: n }) }); }, name);
await page.goto(`${base}/game`);
await sleep(4000);
const clickText = async (t: string) => page.evaluate((txt) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes(txt)) as HTMLButtonElement | undefined;
  b?.click();
  return !!b;
}, t);
console.log("join:", await clickText("Join Game"));
await sleep(500);
console.log("assistant:", await clickText("Assistant ("));
await sleep(3000);
await page.keyboard.press("Escape");
await sleep(200);
await page.keyboard.down("d");
await sleep(700);
await page.keyboard.up("d");
await sleep(1500);
await page.screenshot({ path: out });
console.log("errors:", errors.slice(0, 10));
await browser.close();
