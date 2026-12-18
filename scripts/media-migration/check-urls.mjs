// Exercise the server resolver against the offline lab's SQLite inventory.
// The compiled function receives synthetic keys in a temporary directory. No application config is read.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const run = process.argv[2];
assert.match(run ?? "", /^demo\.[a-zA-Z0-9]{8}$/);
const database = fileURLToPath(new URL(`./.lab/${run}/state/manifest.sqlite`, import.meta.url));
const rows = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", database,
  "SELECT name, target, original_url, new_url FROM objects ORDER BY name"],
{ maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }));

const code = readFileSync(new URL("../../src/lib/media/resolve.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(code, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
});
const keys = rows.filter((row) => row.target.startsWith("public/")).map((row) => row.name);
assert.ok(keys.length > 0);
const dir = mkdtempSync(join(tmpdir(), "storia-url-test-"));
const script = join(dir, "resolve.cjs");
const manifest = join(dir, "verified-public-keys.json");
process.env.SUPABASE_URL = "https://source.invalid";
process.env.R2_PUBLIC_BASE_URL = "https://media.invalid";
try {
  writeFileSync(script, outputText);
  writeFileSync(manifest, JSON.stringify(keys));
  const { createMediaResolver } = createRequire(import.meta.url)(script);
  delete process.env.MEDIA_PROVIDER;
  for (const mode of [undefined, "r2", "supabase"]) {
    if (mode) process.env.MEDIA_PROVIDER = mode;
    const { url } = createMediaResolver();
    for (const row of rows) {
      const legacy = row.original_url ?? `https://source.invalid/storage/v1/object/public/${row.name}`;
      const expected = mode === "r2" && row.new_url ? row.new_url : legacy;
      assert.equal(url(legacy), expected);
      assert.equal(url(expected), expected);
    }
    console.log(`${mode ?? "default"} passed for ${rows.length} URLs including ${rows.length - keys.length} private`);
  }
} finally {
  unlinkSync(script);
  unlinkSync(manifest);
  rmdirSync(dir);
}
