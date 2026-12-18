// Read short-lived GET URLs exclusively from the restricted worker pipe.
// Do not print browser errors, which may contain signed URLs.
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

async function run() {
  const dir = process.argv[2];
  assert.match(dir, /^\/private\/tmp\/storia-public-[A-Za-z0-9]+$/);
  const { verified } = JSON.parse(readFileSync(dir + "/sample.json", "utf8"));
  const urls = JSON.parse(readFileSync(0, "utf8"));
  assert.equal(urls.length, 25);
  const allow = new Set(urls);
  assert.equal(allow.size, 25);
  for (const link of urls) {
    const u = new URL(link);
    assert.match(u.origin, /^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/);
    assert.match(u.pathname, /^\/loratone-media-pilot\/pilot\/[a-f0-9]{24}\/\d\d$/);
  }
  const browser = await chromium.launch({
    channel: "chrome", headless: true, env: { HOME: dir, TMPDIR: dir, PATH: "/usr/bin:/bin" },
    args: ["--disable-background-networking", "--mute-audio"],
  });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const req = route.request();
      if (!allow.has(req.url()) || req.method() !== "GET") return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    const statuses = {};
    page.on("response", (response) => {
      const code = response.status();
      statuses[code] = (statuses[code] ?? 0) + 1;
    });
    const results = [];
    for (let i = 0; i < 25; i += 5) {
      const batch = urls.slice(i, i + 5).map((url, j) => ({ url, type: verified[i + j].type }));
      const checked = await page.evaluate(async (links) => {
        return Promise.all(links.map(async ({ url, type }) => {
          const test = async () => {
            if (type.startsWith("image/")) {
              const image = new Image();
              image.src = url;
              await image.decode();
              return image.naturalWidth > 0 && image.naturalHeight > 0 ? "decoded" : "invalid";
            }
            const audio = new Audio();
            audio.muted = true;
            const wait = (event) => new Promise((resolve, reject) => {
              audio.onerror = reject;
              audio.addEventListener(event, resolve, { once: true });
            });
            const metadata = wait("loadedmetadata");
            audio.src = url;
            await metadata;
            const mid = audio.duration / 2;
            const seeked = wait("seeked");
            audio.currentTime = mid;
            await seeked;
            await audio.play();
            await new Promise((resolve) => setTimeout(resolve, 350));
            audio.pause();
            return audio.currentTime > mid ? "seek-and-play" : "stalled";
          };
          return Promise.race([test().catch(() => "error"),
            new Promise((resolve) => setTimeout(() => resolve("timeout"), 12000))]);
        }));
      }, batch);
      results.push(...checked);
    }
    console.log(JSON.stringify({ statuses, decoded: results.filter(r => r === "decoded").length,
      played: results.filter(r => r === "seek-and-play").length }));
    assert.ok(results.every(r => r === "decoded" || r === "seek-and-play"));
  } finally {
    await browser.close();
  }
}
run().catch(() => { console.error("Browser pilot failed. Sensitive URL details withheld."); process.exitCode = 1; });
