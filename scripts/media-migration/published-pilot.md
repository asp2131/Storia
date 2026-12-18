# Published media pilot

December 18, 2026

**Result** — Three public assets passed the source checks and the offline
browser switch and rollback tests. This run did not connect to Cloudflare.

The Storia Supabase public API returned 11 published books. The query
requested cover URLs and up to three pages per book. It found nine distinct
eligible cover URLs, 33 page images and 31 narrations. No matching composited
page was returned in that subset. Four large images were skipped after HEAD
requests. The catalog, downloaded media and audio range response totaled
1,691,869 response body bytes.

| Public sample | Bytes | Live source check | Chrome replay |
| --- | ---: | --- | --- |
| Cover PNG | 878,985 | Full body matched reported length | Decoded at 1024 × 1024 |
| Page PNG | 696,762 | Full body matched reported length | Decoded at 928 × 1232 |
| Narration MP3 | 99,936 | HTTP 206 and exact 4,096-byte match at midpoint | Seek succeeded and muted playback advanced |

The browser harness rechecked the SHA-256 of each saved sample, loaded the
server resolver with a temporary three-key list and intercepted requests
in fresh offline Chrome contexts. Both the original and simulated R2 URLs
worked. Forced HTTP 503 errors on the simulated R2 origin left all three
unavailable. Explicitly switching back restored both images and audio in a
fresh context. This does not establish automatic fallback, real R2 delivery,
a Vercel rollback time or behavior of already-open Flutter sessions.

Only public GET and HEAD requests reached Supabase. No service-role key,
parent recordings, production writes, deployments or real R2 uploads were
used. Before a live routing change, check a separate R2 test bucket, real
range responses and CORS, and resolve the manual outage recovery risk.
