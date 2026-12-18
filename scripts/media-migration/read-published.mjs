// Explicit read-only smoke test. Uses only the public mobile configuration.
// Run from storia/ with an empty private temp directory and --published-read.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "dotenv";

const [, , flag, dir] = process.argv;
const pilot = flag === "--pilot-read";
assert.ok(pilot || flag === "--published-read");
assert.match(dir, /^\/private\/tmp\/storia-public-[A-Za-z0-9]+$/);
assert.ok(lstatSync(dir).isDirectory() && !(lstatSync(dir).mode & 0o077) && !readdirSync(dir).length);
const origin = "https://gbtohjbmchjgdfwwlhyy.supabase.co";
const config = parse(readFileSync("../mobile-release/.env.client"));
assert.equal(config.SUPABASE_URL, origin);
assert.ok(config.SUPABASE_ANON_KEY);
const prefix = origin + "/storage/v1/object/public/";
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const limit = (pilot ? 40 : 8) * 1024 * 1024;
let bytes = 0;
async function request(url, headers = {}, method = "GET") {
  assert.equal(new URL(url).origin, origin);
  return fetch(url, { method, headers, redirect: "error", signal: AbortSignal.timeout(15000) });
}
async function read(res, cap) {
  const chunks = [];
  let length = 0;
  for await (const chunk of res.body) {
    length += chunk.length;
    bytes += chunk.length;
    if (length > cap || bytes > limit) throw new Error("Read budget exceeded");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const endpoint = new URL("/rest/v1/books", origin);
endpoint.search = new URLSearchParams({
  select: "cover_url,pages(image_url,composited_image_url,narration_url)",
  is_published: "eq.true", order: "inserted_at", limit: "12",
  "pages.order": "page_number", "pages.limit": "3",
});
const catalog = await request(endpoint, { apikey: config.SUPABASE_ANON_KEY });
assert.equal(catalog.status, 200, "Published catalog was not accessible");
const books = JSON.parse((await read(catalog, 256 * 1024)).toString());
const fields = ["cover_url", "image_url", "composited_image_url", "narration_url"];
const candidates = Object.fromEntries(fields.map((field) => [field, new Set()]));
for (const book of books) {
  for (const row of [book, ...book.pages]) {
    for (const field of fields) {
      const url = row[field];
      if (!url?.startsWith(prefix) || /[?#]/.test(url)) continue;
      const parsed = new URL(url);
      const key = decodeURIComponent(parsed.pathname.slice("/storage/v1/object/public/".length));
      if (!parsed.href.startsWith(prefix) || !/^storia-storage\/(books|cover-images|audio|narrations)\//.test(key)
          || /user-narrations|\.\.|%[a-f\d]{2}|\\/i.test(key)) continue;
      candidates[field].add(url);
    }
  }
}
console.log(JSON.stringify({ publishedBooks: books.length, candidates: Object.fromEntries(
  fields.map((field) => [field, candidates[field].size])) }));
const verified = [];
for (const field of fields) {
  const audio = field === "narration_url";
  const quota = pilot ? { cover_url: 5, image_url: 15, composited_image_url: 15, narration_url: 25 }[field] : 1;
  for (const url of [...candidates[field]].slice(0, pilot ? 33 : 4)) {
    if (pilot && verified.length >= quota) break;
    if (verified.some((item) => item.url === url)) continue;
    const head = await request(url, {}, "HEAD");
    const length = Number(head.headers.get("content-length"));
    const type = head.headers.get("content-type")?.split(";")[0] ?? "";
    if (head.status !== 200 || length < 1 || length > (audio ? 3 : 1.5) * 1024 * 1024 ||
        !type.startsWith(audio ? "audio/" : "image/")) {
      console.log(JSON.stringify({ skipped: field, status: head.status, length, type }));
      continue;
    }
    const response = await request(url);
    assert.equal(response.status, 200);
    const body = await read(response, length);
    assert.equal(body.length, length);
    const info = { field, length, type, sha256: sha(body) };
    if (audio) {
      const start = Math.floor(length / 2);
      const end = Math.min(start + 4095, length - 1);
      const range = await request(url, { Range: `bytes=${start}-${end}` });
      info.rangeStatus = range.status;
      if (range.status === 206) {
        assert.equal(range.headers.get("content-range"), `bytes ${start}-${end}/${length}`);
        assert.ok((await read(range, 4096)).equals(body.subarray(start, end + 1)));
      } else await range.body.cancel();
    }
    console.log(JSON.stringify(info));
    if (pilot && verified.some((item) => item.sha256 === info.sha256)) continue;
    const name = pilot ? String(verified.length + 1).padStart(2, "0") : field;
    writeFileSync(join(dir, name), body, { flag: "wx", mode: 0o600 });
    verified.push({ ...info, url, key: decodeURIComponent(url.slice(prefix.length)) });
    if (!pilot) break;
  }
}
writeFileSync(join(dir, "sample.json"), JSON.stringify({ origin, verified }), { flag: "wx", mode: 0o600 });
console.log(JSON.stringify({ sampled: verified.length, bytes }));
assert.ok(verified.some((item) => item.rangeStatus === 206) && verified.some((item) => item.type.startsWith("image/")));
if (pilot) assert.equal(verified.length, 25);
