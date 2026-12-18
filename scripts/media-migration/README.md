# Offline media migration rehearsal

Run from `storia/scripts/media-migration` as a non-root user with a local Docker
daemon at `/var/run/docker.sock`. The launcher uses a pinned Python 3.12 image and
`--pull=never`. If the image is missing, the one-time download is separate from
the offline tests.

```sh
docker --host unix:///var/run/docker.sock pull python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
./lab test
./lab demo --count 5951
```

The demo creates a fresh ignored folder under `.lab/` and prints its name.
It seeds generated files, saves a SQLite inventory, runs a read-only plan,
copies three files, resumes the rest, then verifies and audits the result.
Each step starts a separate container. No project environment file, home
directory, Docker socket or cloud credentials are mounted into the containers.
Containers have no external network interface, a read-only root filesystem,
no capabilities and a temporary scratch area. Only the four Python files and
the selected synthetic directories are mounted. Unit tests use scratch data only.

| Command | Writable data mount | Behavior |
| --- | --- | --- |
| seed | source | Generate deterministic data in a new store |
| inventory | state | Create the manifest once, refusing replacement |
| plan | none | Report pending copies and conflicts |
| copy | destination | Refuse conflicts, skip matching files and read back new writes |
| verify, reconcile | none | Rehash both stores and compare with the manifest |
| audit | none | Regenerate expected metadata and bytes without consulting the manifest or migration code |

## Resume or recheck a demo

Use the printed directory name, without the parent path. The count for audit
must match the original seed. Commands below reference the completed local run.

```sh
./lab --run demo.2mgbWc2j plan
./lab --run demo.2mgbWc2j copy
./lab --run demo.2mgbWc2j verify
./lab --run demo.2mgbWc2j audit --count 5951
```

For step-by-step testing, run `./lab seed --count 12`, then `./lab inventory`,
`./lab plan`, `./lab copy --limit 3`, `./lab copy`, `./lab verify` and
`./lab audit --count 12`. These use a single default workspace separate from
the named demos. Run one command at a time per workspace.

A plan or limited copy can succeed with pending objects. Verification fails
with pending files, source drift, mismatches or extras. Reconciliation only
reports discrepancies. An interrupted stream is discarded before publication.
A hard kill can leave a staging directory, which blocks the next run. Inspect
it and start a fresh demo if necessary. No automatic overwrite or cleanup
of conflicting objects is provided.

## Scope

The adapter stores a body and metadata under each hashed key. Directory names
simulate public and private placement. Only public objects receive example
URLs under reserved `.invalid` hosts. No real URL resolution, cloud access
control, S3 calls, database edits, application changes or cutover are exercised.
The writable destination mount grants local filesystem write access including
deletion. The copier refuses overwrites in code. Never point this lab at live
data. Cloud credentials and permissions require a separate implementation.

## Full-size S3 rehearsal

From this directory, prepare the images once. This step uses the registries
and PyPI. Docker receives only the runtime recipe on stdin.

```sh
docker --host unix:///var/run/docker.sock pull rustfs/rustfs@sha256:69bd3c4d8d79b74723bfd68c9fbd9085155d4d4b44a5a136d87502f3075cc68c
docker --host unix:///var/run/docker.sock build -t storia-synthetic-s3:1 - < s3-runtime
./s3-lab smoke
./s3-lab full
```

The full run uses two disposable RustFS servers, each with its own anonymous
Docker volume. Allow several GB of free disk for data and storage overhead.
The client, gateway and stores run on two internal Docker networks with no
published ports. Only the gateway joins both networks. The worker and gateway
each mount a single read-only Python file. Credentials are generated per run
for the two temporary local servers. The launcher accepts no provider endpoints.
It cleans up its containers, anonymous volumes and networks on exit. Logs
remain in the printed `.lab/s3.*` directory. Start a fresh run for each rehearsal.

The full recipe creates 1,850 objects totaling 334 MiB and 4,101 totaling
588 MiB. These follow the units used in the earlier PostgreSQL size report.
Deterministic SHAKE-256 output stands in for media, including empty and 6 MiB
objects, colliding names across buckets, a private recording, and encoded keys.
The smoke recipe uses 36 objects and 922 KiB. Both exercise the same stages.

1. **Seed** creates local buckets and synthetic source objects.
2. **Copy** checks paginated listings, downloads and hashes each source,
   conditionally writes each target with `If-None-Match: *`, then compares
   its bytes and metadata after downloading it again. The gateway blocks
   source writes. A lost success response leads to a conditional retry.
   A 412 is only accepted after a matching read-back.
3. **Resume** runs a separate persistent 503 probe against a synthetic path.
   Five failed attempts must produce an error. The repeat pass then checks
   every existing object with writes blocked.
4. **Audit** re-lists both stores, derives expected payloads independently
   from the deterministic recipe, then checks sizes, SHA-256 digests,
   placement, content types, cache control and custom metadata for both copies.

The gateway truncates one download, injects one HTTP 503, disconnects during
one upload and drops one successful upload response after storage commits it.
It logs each fault. The client uses at most five total attempts per object
operation with 100, 200, 400 and 800 ms delays. Startup has a separate readiness
budget. Listing failures stop the run. No provider credentials or production
operations are involved.

This integration test uses a dedicated S3 client with an in-memory inventory.
It exercises single-request PUTs over local HTTP. It does not test TLS,
multipart uploads, real provider policies, public delivery, old URL redirects
or live changes to source media. Private and public bucket names simulate
placement only. The gateway restricts operations, not individual user access.

## Public media URLs and rollback

The server resolver in `src/lib/media/resolve.ts` uses three inputs.

- `MEDIA_PROVIDER` defaults to `supabase`. Only the exact value `r2` opts in.
- `R2_PUBLIC_BASE_URL` is the HTTPS origin serving public objects at
  `/<original-bucket>/<object-key>`. Set it without a path or credentials.
- `src/lib/media/verified-public-keys.json` is a build-time list of exact,
  decoded public keys such as `["storia-storage/books/1/page 1.png"]`.
  The checked-in list is empty. Only include verified, immutable public objects.
  Exclude keys that writers may replace in place until freshness is handled.

The source origin comes from `SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_URL`.
The resolver only changes matching public links at presentation time. It
preserves the encoded path, fragment and supported query parameters (`v`,
`version`, `download`, `t`). Signed, private, external, unlisted and new
objects retain the original URL. It never fetches or probes a URL.

The book catalog, continue reading, reader, pronunciation manifest, library,
book metadata and landing shelf use this resolver. Editor and soundscape
inputs, parent recordings, direct mobile reads, storage writes and database
values stay on the original provider.

Run the synthetic compatibility check from the Storia web root with Node,
SQLite CLI and the project's installed dependencies. Use the directory ID
from a local `./lab demo --count 5951` run.

```sh
node scripts/media-migration/check-urls.mjs demo.2mgbWc2j
```

This compiles the actual resolver with a temporary copy of the synthetic key
list. It checks the default, R2 and rollback modes for each fixture without
editing the app's list or environment. The Vitest suite in `src/lib/media`
also exercises mocked API responses and rejects unsafe URL variants.

### Rollback behavior

Keep the original files online. Switch `MEDIA_PROVIDER` to `supabase` or
unset it, then restart the local server. Hosted deployments need a new
deployment with that setting, or a rollback to the prior Supabase build.
Rebuild static pages such as the landing page. Confirm that a fresh reader
API response matches the original. Existing clients may retain cached URLs
until they refresh. Keep both providers available during that window.

There is no automatic failover after an R2 HTTP error. This flag affects
newly rendered URLs only. It cannot redirect an old Supabase hostname or
replace URLs already stored on a device. No public bucket or DNS change
is needed to run these local tests.

## Published sample pilot (separate from the synthetic lab)

[Read-only pilot results](published-pilot.md) describe the public Supabase
sample and subsequent offline replay. The following first step contacts the
live public catalog and incurs download traffic. Run only for a live sample
test, from the Storia web root on macOS.

```sh
sample=$(mktemp -d /private/tmp/storia-public-XXXXXXXX)
node scripts/media-migration/read-published.mjs --published-read "$sample"
node scripts/media-migration/replay-published.mjs "$sample"
```

The read step requires the sibling release app's public configuration,
checks the source hostname and requests only published media fields. It
uses GET and HEAD, checks file sizes, rejects redirects and reads up to four
sample assets. The replay uses installed Chrome, isolated browser contexts
and a temporary resolver manifest. Its R2 responses are simulated. Discard
the temporary sample directory after reviewing the results.

## Loratone 25-object pilot

These commands interact with live services. The read-only source step uses
only published media. The upload step writes only to `loratone-media-pilot`.
Never send secret values or session contents to chat. Keep the private
bucket separate from the app's public media origin.

1. Confirm the R2 parent API token grants Object Read & Write for only
   `loratone-media-pilot`. Run `python3 -I pilot_session.py` interactively.
   It verifies the token with Cloudflare and saves a locally signed, 30-minute
   temporary session with exactly 25 generated keys and no list/delete action.
2. Set `session` to the printed file path. Run `./r2-pilot check "$session"`.
   This tests HEAD access for the 25 keys and expects HTTP 403 outside the
   allowed paths. It cannot confirm write permissions until a conditional PUT.
3. From the Storia web directory, use `read-published.mjs --pilot-read` as
   shown below. Reuse the same private sample directory for follow-up tests
   to avoid additional source transfers.
4. Run upload only when authorized. All writes require an absent key, and
   read-back verification compares body, content type and SHA-256 metadata.
   Audio objects also get a mid-file range check. A 403 stops the upload.
   An existing object is accepted only after read-back matches the sample.

```sh
# From the web project root. This uses the public mobile config.
sample=$(mktemp -d /private/tmp/storia-public-XXXXXXXX)
node scripts/media-migration/read-published.mjs --pilot-read "$sample"
node scripts/media-migration/replay-published.mjs "$sample"
# Replay above is offline and does not establish live R2 availability.
./scripts/media-migration/r2-pilot upload "$session" "$sample"
./scripts/media-migration/r2-pilot check "$session"
```

The worker uses the local Docker runtime built above, a read-only root,
a read-only sample mount and temporary credentials via stdin. The session
contains the access key ID and a derived secret. It is sensitive until
expiry. Each new session selects a new set of object names. After any
partial run, reconcile the old keys before issuing a new session.

For a live browser check after the uploads, use the following pipeline from
the web project root while the pilot session has more than two minutes left.
Keep the pipe intact. Its intermediate output contains signed GET URLs and
must never be logged or saved. Chrome uses a temporary profile with requests
limited to those 25 URLs. No public domain or application deployment is needed.

```sh
set -o pipefail
./scripts/media-migration/r2-pilot browser "$session" | node scripts/media-migration/browser-pilot.mjs "$sample"
```

The optional `compare` mode uses the same arguments as `upload`. Only run it on
an existing pilot sample. It tries the first conditional PUT with and without
the SDK's Expect handshake and requires HTTP 412 for each, then checks the
stored bytes. A duplicate test cannot isolate failures on first creation.

## Loratone production preparation

Both R2 buckets are private during migration. The Wrangler-format policy in
`loratone-media.cors.json` applies to `loratone-media` only. It allows browser
reads from the three production origins and does not publish objects. Leave
`loratone-private` without a public domain, development URL or CORS policy.

Use the Cloudflare R2 user token named `loratone-storage-migration` with a
24-hour lifetime and Object Read & Write for just those two buckets. Keep the
parent value in a password manager. At the start of an authorized copy window
run the following from the project root in your own terminal.

```sh
python3 -I scripts/media-migration/pilot_session.py --migration
```

Enter the account ID and user token value at the hidden prompts. Token
verification does not confirm the assigned buckets. The helper writes two
separate temporary session files with mode 0600 under a new owner-only
directory. Pass each worker only the file for its destination. Sessions
authorize GET, HEAD and PUT and expire in 30 minutes or earlier if the
parent expires or is revoked. Do not pass these to the pilot-only worker.

Before copying, review the actual source inventory against MIGRATION_PREFIXES.
The proposed media prefixes are books, cover-images, audio, narrations under
storia-storage and character assets. Private access covers
storia-storage/user-narrations/. Unclassified objects must be reviewed, and
a prefix alone never establishes that a file is public. Validate access
with a read-only probe and enforce conditional PUT on the copy client.
No DNS change, copy or production routing change is part of issuance.

## Full-library transfer

Commands below run from the web project root with the local Python Docker
image prepared above. A production run requires an authorized Supabase read
and scoped R2 sessions. No command changes app flags, publishes objects,
updates DNS or deletes any remote data.

1. Run `node scripts/media-migration/inventory.mjs inventory run-ID` with a
   new lowercase run ID. This machine's trusted pooler config must match the
   pinned Supabase project and the CA must be available. The SELECT transaction
   is read-only. Run again with `references` in place of `inventory` to
   intersect published URLs with the storage manifest.
2. The destination for all parent recordings and the source PDFs is
   `loratone-private`. Both R2 buckets stay private. Other objects are stored
   under their original bucket/key in `loratone-media`. Do not make that bucket
   public as a whole. It contains unpublished assets. Any unexpected path or
   privacy mismatch stops staging for review.
3. Use `python3 -I scripts/media-migration/stage_source.py run-ID --sample`
   then `--stage`. It reads existing public Supabase objects via HTTPS and
   checks source lengths and object tags, including multipart digests. Files
   are stored under hashed names in owner-only folders, with SHA-256 recorded
   per file. The same run can resume without downloading intact files twice.
   Never publish, share, or commit the .lab directory.
4. Use `./scripts/media-migration/r2-migrate check run-ID BUCKET SESSION_DIR`
   for each target with the directory printed by the migration helper. Then
   use `copy` and `verify` as the first argument for each bucket. Each worker
   sees only one bucket's credential and staged objects. Existing files must
   match exactly. Writes require If-None-Match *. A conflict stops the job
   without overwriting. When a session expires, reissue before resuming.
5. Run `python3 -I scripts/media-migration/audit_transfer.py run-ID` and
   `node scripts/media-migration/inventory.mjs reconcile run-ID`. A successful
   audit validates receipts for both complete passes and recomputes digests.
   It cannot detect unrelated objects outside the manifest without a separate
   inventory. A changed source requires reconciliation before cutover.
   Refresh the published reference list before preparing any delivery release.
   Delete local staging copies after successful verification and reconciliation.
