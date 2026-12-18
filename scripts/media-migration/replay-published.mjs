// Local browser replay. Only the separate read-published script contacts Supabase.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import ts from "typescript";

const dir = process.argv[2];
assert.match(dir, /^\/private\/tmp\/storia-public-[A-Za-z0-9]+$/);
const { origin, verified } = JSON.parse(readFileSync(join(dir, "sample.json"), "utf8"));
const target = "https://media.invalid";
const prefix = origin + "/storage/v1/object/public/";
const files = new Map();
for (const [index, item] of verified.entries()) {
  assert.ok(["cover_url", "image_url", "composited_image_url", "narration_url"].includes(item.field));
  const name = verified.length === 25 ? String(index + 1).padStart(2, "0") : item.field;
  const body = readFileSync(join(dir, name));
  assert.equal(createHash("sha256").update(body).digest("hex"), item.sha256);
  assert.ok(item.url.startsWith(prefix));
  files.set(item.key, { ...item, body });
}
const script = join(dir, "resolve.cjs");
const manifest = join(dir, "verified-public-keys.json");
const source = readFileSync(new URL("../../src/lib/media/resolve.ts", import.meta.url), "utf8");
writeFileSync(script, ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020,
} }).outputText, { flag: "wx" });
writeFileSync(manifest, JSON.stringify([...files.keys()]), { flag: "wx" });
const { createMediaResolver } = createRequire(import.meta.url)(script);
unlinkSync(script);
unlinkSync(manifest);
process.env.SUPABASE_URL = origin;
process.env.R2_PUBLIC_BASE_URL = target;
const browser = await chromium.launch({
  channel: "chrome", headless: true, env: { HOME: dir, TMPDIR: dir, PATH: "/usr/bin:/bin" },
  args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--mute-audio"],
});
try {
  for (const phase of ["original", "r2", "outage", "rollback"]) {
    const switched = phase === "r2" || phase === "outage";
    process.env.MEDIA_PROVIDER = switched ? "r2" : "supabase";
    const { url } = createMediaResolver();
    const context = await browser.newContext({ serviceWorkers: "block", offline: true });
    const requested = new Set();
    await context.route("**/*", async (route) => {
      const request = route.request();
      const expectedPrefix = switched ? target + "/" : prefix;
      if (!request.url().startsWith(expectedPrefix)) return route.abort();
      const key = decodeURIComponent(request.url().slice(expectedPrefix.length));
      const item = files.get(key);
      if (!item) return route.abort();
      requested.add(key);
      if (phase === "outage") return route.fulfill({ status: 503, body: "" });
      const { body, type } = item;
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range || "");
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(body.length - 1, Number(range[2])) : body.length - 1;
      const headers = { "accept-ranges": "bytes", "access-control-allow-origin": "*" };
      if (range) headers["content-range"] = `bytes ${start}-${end}/${body.length}`;
      return route.fulfill({ status: range ? 206 : 200, headers, contentType: type, body: body.subarray(start, end + 1) });
    });
    const page = await context.newPage();
    const links = verified.map((item) => {
      const src = url(item.url);
      assert.equal(src, switched ? target + "/" + item.url.slice(prefix.length) : item.url);
      return { src, type: item.type };
    });
    const results = await page.evaluate(async (links) => {
      return Promise.all(links.map(async ({ src, type }) => {
        if (type.startsWith("image/")) {
          const img = new Image();
          img.src = src;
          try { await img.decode(); } catch { return "unavailable"; }
          return [img.naturalWidth, img.naturalHeight];
        }
        const player = new Audio();
        player.muted = true;
        const wait = (event) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("timeout: " + event)), 8000);
          player.onerror = () => { clearTimeout(timer); resolve(false); };
          player.addEventListener(event, () => { clearTimeout(timer); resolve(true); }, { once: true });
        });
        const ready = wait("loadedmetadata");
        player.src = src;
        if (!await ready) return "unavailable";
        const mid = player.duration / 2;
        const seek = wait("seeked");
        player.currentTime = mid;
        if (!await seek || Math.abs(player.currentTime - mid) > 0.1) throw new Error("seek failed");
        await player.play();
        await new Promise((resolve) => setTimeout(resolve, 350));
        player.pause();
        if (!(player.currentTime > mid)) throw new Error("playback did not advance");
        return "seek-and-play";
      }));
    }, links);
    assert.equal(requested.size, files.size);
    for (const [index, result] of results.entries()) {
      if (phase === "outage") assert.equal(result, "unavailable");
      else if (links[index].type.startsWith("audio/")) assert.equal(result, "seek-and-play");
      else assert.ok(Array.isArray(result) && result.every((value) => value > 0));
    }
    console.log(JSON.stringify({ phase, decoded: results.filter(Array.isArray).length,
      played: results.filter((value) => value === "seek-and-play").length,
      unavailable: results.filter((value) => value === "unavailable").length }));
    await context.close();
  }
} finally {
  await browser.close();
}
