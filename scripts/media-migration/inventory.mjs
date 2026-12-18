// Read only storage metadata. Do not send database credentials to a copy worker.
import { readFileSync, writeFileSync, lstatSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { parse } from "dotenv";
import pg from "pg";

const ref = "gbtohjbmchjgdfwwlhyy";
const base = fileURLToPath(new URL(".", import.meta.url));

async function snapshot(references = false) {
  const config = readFileSync(resolve(base, "../../../mobile/.env"), "utf8");
  const line = config.split("\n").find((l) => l.includes(".pooler.supabase.com"));
  const uri = new URL(parse(line.replace(/^#\s*/, "")).DATABASE_URL);
  if (!uri.hostname.endsWith(".pooler.supabase.com") || !uri.username.endsWith("." + ref)) {
    throw Error("Unexpected project");
  }
  uri.search = "";
  const db = new pg.Client({
    connectionString: uri.href,
    ssl: { ca: readFileSync("/private/tmp/storia-ca-2021.crt"), rejectUnauthorized: true },
    connectionTimeoutMillis: 8000,
  });
  try {
    await db.connect();
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL statement_timeout = 15000");
    if (references) {
      const { rows } = await db.query(`
        WITH published AS (SELECT id,cover_url FROM public.books WHERE is_published IS TRUE),
        visible_pages AS (SELECT p.id,p.image_url,p.composited_image_url,p.narration_url
                           FROM public.pages p JOIN published b ON b.id=p.book_id)
        SELECT DISTINCT url FROM (
          SELECT cover_url AS url FROM published
          UNION ALL SELECT image_url FROM visible_pages
          UNION ALL SELECT composited_image_url FROM visible_pages
          UNION ALL SELECT narration_url FROM visible_pages
          UNION ALL SELECT a.audio_url FROM public.page_audio_assignments a JOIN visible_pages p ON p.id=a.page_id
          UNION ALL SELECT a.audio_url FROM public.page_overlay_narrations a JOIN visible_pages p ON p.id=a.page_id
          UNION ALL SELECT a.full_word_url FROM public.book_pronunciations a JOIN published b ON b.id=a.book_id
          UNION ALL SELECT a.breakdown_url FROM public.book_pronunciations a JOIN published b ON b.id=a.book_id
        ) assets WHERE url IS NOT NULL`);
      await db.query("ROLLBACK");
      return rows;
    }
    const { rows } = await db.query(`
      SELECT o.id, o.bucket_id AS bucket, o.name, b.public AS public,
             o.updated_at AS modified, o.metadata->>'size' AS bytes,
             o.metadata->>'mimetype' AS mime, o.metadata->>'eTag' AS etag,
             o.metadata->>'cacheControl' AS cache,
             EXISTS (SELECT 1 FROM public.user_narration_page n
                       WHERE n.audio_path = o.name) AS personal
        FROM storage.objects o JOIN storage.buckets b ON b.id = o.bucket_id
       ORDER BY o.bucket_id, o.name`);
    await db.query("ROLLBACK");
    if (!rows.length) throw Error("Empty source");
    return rows;
  } finally {
    await db.end();
  }
}

async function main() {
  const [mode, id] = process.argv.slice(2);
  if (!["inventory", "reconcile", "references"].includes(mode) || !/^run-[a-z0-9-]{1,50}$/.test(id ?? "")) {
    throw Error("Use inventory or reconcile and a run ID");
  }
  process.umask(0o077);
  const root = join(base, ".lab");
  if (!lstatSync(root).isDirectory()) throw Error("Expected local lab");
  const dir = join(root, id);
  const rows = await snapshot(mode === "references");
  if (mode === "references") {
    const prefix = "https://" + ref + ".supabase.co/storage/v1/object/public/";
    const source = JSON.parse(readFileSync(join(dir, "inventory.json"), "utf8"));
    const eligible = new Set(source.filter(r => r.public && !r.personal &&
      /^(image|audio)\//.test(r.mime) && r.bucket === "storia-storage" &&
      /^(books|cover-images|narrations|audio)\//.test(r.name) &&
      !/user-narrations/i.test(r.name)).map(r => r.bucket + "/" + r.name));
    const published = new Set();
    for (const {url} of rows) {
      if (!url.startsWith(prefix) || /[?#]/.test(url)) continue;
      const key = decodeURIComponent(url.slice(prefix.length));
      if (eligible.has(key)) published.add(key);
    }
    writeFileSync(join(dir, "published.json"), JSON.stringify([...published].sort()), {mode:0o600});
    console.log({references:rows.length, matched:published.size, excluded:rows.length-published.size});
    return;
  }
  const json = JSON.stringify(rows);
  if (mode === "reconcile") {
    const same = readFileSync(join(dir, "inventory.json"), "utf8") === json;
    console.log(JSON.stringify({ unchanged: same, objects: rows.length }));
    if (!same) process.exitCode = 1;
    return;
  }
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, "inventory.json"), json, { flag: "wx", mode: 0o600 });
  const categories = new Map();
  for (const row of rows) {
    const folder = row.name.split("/")[0];
    const safe = /^(audio|books|cover-images|narrations|user-narrations|pdfs|images|characters)$/i.test(folder);
    const key = [row.bucket, row.public, row.personal, safe ? folder : "other"].join(" ");
    const group = categories.get(key) ?? { count: 0, bytes: 0, missingEtag: 0 };
    group.count++;
    group.bytes += Number(row.bytes);
    if (!row.etag) group.missingEtag++;
    categories.set(key, group);
  }
  console.log(JSON.stringify({ id, count: rows.length, groups: Object.fromEntries(categories) }));
}
main().catch((error) => {
  console.error("Inventory stopped", String(error.code ?? error.name).slice(0, 40));
  process.exitCode = 1;
});
