# Sarthak Panda: Interactive Portfolio

Minimalist dark-mode developer portfolio with an animated interactive 3D graph background, live GitHub contribution heatmap and commit feed, interactive C++/shell terminal, profile photo, bundled CV PDF, and a Markdown + LaTeX blog with an authenticated admin editor.

## Project Structure
- `Dockerfile`: Lightweight Node 20 Alpine image (zero external npm dependencies).
- `render.yaml`: Render Blueprint for 1-click Docker Web Service deployment.
- `server.js`: Static file server, cached `/api/github` proxy, signed HttpOnly admin auth, and `/api/blogs` CRUD API.
- `seed/blogs.json` & `data/blogs.json`: Starter blog posts and runtime JSON store.
- `public/`: `index.html`, `styles.css`, `app.js`, `profile.jpg`, and `Sarthak_Panda_CV.pdf`.

## Immersive 3D (`public/immersive.js`)
- **Work stack** (`#stack`): a sticky isometric stack (User Space / Kernel / Network / Hardware) that explodes open and makes one full 360 degree turn as you scroll. A panel beside it walks through education, experience and projects: one card expands per scroll step while the previous one folds away, and the matching layer lights up. The cards are plain HTML in `index.html` (`.d-item`, `data-step`, `data-layer`), so editing the content never touches the 3D code. Click a card or a layer label to jump to it.
- **Four live cards** (`#interests`): CPU package with LGA pin field, CUDA grid launch (image -> blocks -> SMs), network topology, neural / MCP pipeline.
- Everything is procedural (no external models or textures). Three.js r170 is vendored in `public/vendor/three/`, so CSP stays `script-src 'self'`. It loads only when the sections near the viewport, uses one shared render loop, pauses off-screen (and pauses the 2D background while the stack plays), and falls back to a plain list without WebGL.
- `prefers-reduced-motion` makes the ambient scenes calmer (0.45x speed) but never freezes them, because OS-level "animation effects off" is common on Windows and a frozen canvas looks broken.

## Live telemetry (terminal)
- `leetcode`: solved / total problems and percentage, from `GET /api/leetcode` (server-side GraphQL proxy, cached 30 min, serves the last good value if LeetCode is unreachable). Set `LEETCODE_USERNAME` to change the account.
- `cpu`, `gpu`, `ram`, `net`: what the visitor's browser reports about their own machine. `fps`, frame time and JS heap are measured live. `cgpa` is static.

## Blog (`/blog`) and Admin (`/admin`)
- The blog lives on its own pages: `/blog` (a discovery page) and `/blog/<slug>` (article with table of contents). It is no longer part of the landing page.
- **Discovery page (`/blog`):** search (title, summary, tags, categories; debounced, server-side, stale responses discarded), a featured hero carousel, category tiles, a paged Latest list, optional editorial shelves, and topic chips with real counts. Category, topic and search combine, live in the URL (`/blog?category=hpc&tag=C&q=sched`, `/blog?view=all`) and work with Back/Forward. Only sections with real published posts are rendered; nothing is padded.
- **Categories** are a registry managed at `/admin#categories` (name, optional description and icon, order). Assign them per post in the editor; a post can be in several. Older posts that were never given categories are filed by matching their tags against each category's *auto-match tags* until they are saved with an explicit choice. Starter categories live in `seed/categories.json` (file backend) and in the Supabase migration.
- **Featured:** mark posts with “☆ Feature” in the dashboard (or the editor) and reorder them in the *Featured on /blog* panel. Drafts can be featured in advance: they are marked *Scheduled draft* in the panel, never appear publicly, keep their place in the order and go live in that slot when published. The carousel shows the first 6 published picks. With nothing featured, `/blog` spotlights the newest posts automatically. Reordering is one atomic operation (a single file write, or one SQL statement on Supabase via `blog_set_featured_order`); the admin always sends the complete list, so retrying is safe, and a stale list is rejected instead of half-applied.
- **Deleting a category** removes it from every post that listed it (one atomic write / `blog_strip_categories`), leaving content, tags, status and `updatedAt` untouched. If that clean-up is ever interrupted, the leftover ids are ignored on /blog and the Categories page offers a one-click *Clean up*.
- **Shelves** (`SECTION_DEFS` in `server.js`): *Deep dives* (10+ min reads), *Recently updated*, and *More in &lt;category&gt;* appear on their own once enough posts qualify.
- Posts are Markdown with **LaTeX math** (rendered by self-hosted KaTeX): `$a^2+b^2=c^2$` inline, `$$ ... $$` for display equations, `\$` for a literal dollar sign. Tables, code fences, quotes, nested lists and figures are supported.
- **Images:** set a cover image and drag-drop / paste / upload images into the editor (PNG, JPEG, WebP, GIF, up to 6 MB). Files are stored in `DATA_DIR/uploads`; unreferenced uploads are cleaned up automatically.
- Posts can be saved as **Drafts** (hidden from the public site and API).
- The admin dashboard is at `/admin` (not linked from the public site, `noindex`).

## Secure admin sign-in
- Credentials come from environment variables: `ADMIN_USERNAME` (default `admin`) and `ADMIN_PASSWORD_HASH`, a salted **scrypt** hash. Generate it locally with `npm run hash-password`. No plaintext password is stored or compared.
- Optional **2FA (TOTP)**: run `npm run totp-setup`, add the key to an authenticator app, and set `ADMIN_TOTP_SECRET`. Codes cannot be replayed.
- Server-side sessions with random 256-bit IDs, `HttpOnly` + `SameSite=Strict` (+ `Secure` on HTTPS) cookies, 12 h idle / 7 day absolute expiry, revoked on sign-out.
- Brute-force protection: 5 failures lock an IP for 15 minutes, plus a global limit; every attempt takes the same minimum time and error messages do not reveal which field was wrong.
- CSRF protection on all write requests (custom header + same-origin check), strict CSP and other security headers, upload validation by magic bytes (SVG is rejected).
- If `ADMIN_PASSWORD_HASH` is not set, sign-in is disabled. The legacy `BLOG_ADMIN_PASSWORD` is still accepted (hashed in memory at startup) so existing deployments keep working, but note the sign-in form now asks for a **username** (`ADMIN_USERNAME`, default `admin`).
- Run `npm test` for the integration test suite.

## Run Locally with Docker
```bash
docker build -t sarthak-portfolio .
docker run -p 10000:10000 \
  -e ADMIN_USERNAME=sarthak \
  -e ADMIN_PASSWORD_HASH='scrypt$16384$8$1$...' \
  sarthak-portfolio
```
Open `http://localhost:10000`.

## Deploy on Render
1. Push the `sarthak-panda-portfolio` folder to a GitHub repository.
2. In Render Dashboard, click **New + > Blueprint** (uses `render.yaml`) or **New + > Web Service** with **Runtime: Docker**.
3. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` (and optionally `ADMIN_TOTP_SECRET`) in Render Environment Variables. Generate them with `npm run hash-password` / `npm run totp-setup`.
4. **Persisting blog posts across redeploys:** set up Supabase below (free, recommended), or attach a Render Persistent Disk at `/var/data` with `DATA_DIR=/var/data`. Without either, posts created in the UI live on Render's ephemeral disk and vanish on every deploy/restart.
5. *(Optional)* Add `GITHUB_TOKEN` in Render to raise the GitHub API rate limit from 60 to 5,000 requests/hour.

## Blog storage (durable, scalable)

The blog talks to a storage backend chosen by environment variables:

| Backend | When | Notes |
| --- | --- | --- |
| `file` | default | `data/blogs.json` + uploads folder. Fine locally, or on a host with a persistent disk (`DATA_DIR`). |
| `supabase` | `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` set | Postgres table + Storage bucket over plain HTTPS (no npm dependencies). Survives redeploys, and images live in the bucket. |

**Supabase setup (about 5 minutes, free tier):**
1. Create a project at supabase.com.
2. SQL Editor: paste and run `scripts/supabase.sql` (creates the `posts` table with row-level security on, and a public `blog-uploads` bucket).
3. Project Settings > API: copy the **Project URL** and the **service_role** key. Add them to Render as `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`. Keep the key secret; it is only ever used server-side.
4. SQL Editor: run `supabase/migrations/20261208000000_discussions.sql`, then `supabase/migrations/20261209000000_blog_categories.sql` (the category registry; safe to re-run, never recreates a category you deleted). Posts need no schema change: `categories`, `featured` and `featuredOrder` live in the existing `meta` column. Until this migration is run, `/blog` uses the starter categories read-only and the admin shows a notice.
5. Deploy. On first boot against an empty table, the posts in `data/blogs.json` / `seed/blogs.json` are imported automatically, so nothing is lost.

**Reliability:** reads come from an in-memory index (refreshed in the background every minute, instantly after any edit), so a database blip does not take the blog down: the last good copy is served. Writes are never silently dropped; if storage is down the editor shows an error and your text stays on screen. `/health` always returns 200 (so the host does not restart the app over a DB blip) and includes a `storage` block with `ok`/`error`. Keep using **Export backup** in the admin for an offline copy (one `blog-backup.json` with every post, the category registry and the images they use; **Import backup** restores all of it, and still accepts older backups and post-only `blogs.json` files). Unreferenced images are only cleaned up after 7 days; Supabase's own backups depend on your plan.

**Speed / scale:** the post index lives in memory and is paged (`/api/blogs?limit=12&before=...&q=...&tag=...&category=...`, with a `createdAt~id` cursor so posts sharing a timestamp are never skipped; `/api/blog/discover` returns featured posts, categories, topics and shelves), so cost per request does not grow with the number of posts; post bodies are fetched individually and cached. The first page of posts (or the opened post) is embedded in the HTML, responses are gzip-compressed, and hovering a card prefetches the post. On Render's free plan the service sleeps after ~15 minutes idle and the first request wakes it (30-60 s); point a free uptime pinger (for example UptimeRobot, every 5 minutes) at `/health`, or use a paid instance, to avoid that.

**Restoring posts:** in the admin, **Import backup** accepts a `blogs.json` exported earlier (existing ids are skipped, so it is safe to repeat). If the blog shows no posts after enabling Supabase, check `/health`: `storage.error` shows what Supabase rejected (for example a wrong key or the SQL not having been run).

## Discussions (comments under every article)

Threaded, moderated reader discussions with GitHub identities, built into the existing Node server (still zero npm dependencies).

**What readers get:** two-level threads (a reply to a reply stays in the thread and shows "replying to …"), Markdown with syntax-highlighted code blocks, tables and LaTeX, Write/Preview editor with shortcuts (Ctrl/Cmd+Enter, Ctrl+B/I/K), GitHub-style reactions (👍 ❤️ 🚀 👀 🎉), edit/delete own comments, permalinks, reports, and optional guest comments. The section lazy-loads near the end of the article; if it fails the article is unaffected.

**Architecture:** Browser → this server → Supabase (PostgREST over HTTPS, service-role key server-side only). Code in `lib/discussions/`:

| File | Role |
| --- | --- |
| `index.js` | HTTP routes, wiring, optional Turnstile |
| `service.js` | every rule: validation, visibility, ownership, moderation |
| `auth.js` | GitHub sign-in via Supabase Auth (PKCE, server-side exchange), signed member cookies |
| `repo-supabase.js` / `repo-file.js` | storage (Supabase in production, a JSON file locally and in tests) |
| `render.js` | server-side Markdown render + HTML allowlist check |
| `ratelimit.js` | in-memory limits keyed by member id or a salted IP hash (raw IPs are never stored) |

**Moderation:** `/admin` → **Comments**. Every new comment is pending unless it comes from you (published immediately) or from a member you marked *trusted* while *Auto-approve trusted* is on. Editing an approved comment sends the edit to review while readers keep seeing the approved text. Queues: Pending (incl. edits), Approved, Reported, Rejected, Deleted. You can reply as the author, pin, restore, delete forever, trust or block members, bulk-moderate, pause discussions site-wide, switch guest comments off, and set each post's discussion to Open, Closed (read-only) or Hidden (also in the post editor). When you are signed in to `/admin`, the article page lets you post as the author and approve/reject inline.

### One-time setup

1. **Database:** Supabase → SQL Editor → run `supabase/migrations/20261208000000_discussions.sql` (after `scripts/supabase.sql`). It is safe to re-run, never deletes data, enables RLS with no policies for the public keys, and grants `service_role` what it needs (this also fixes the earlier `42501 permission denied` on `public.posts`).
2. **GitHub OAuth app:** GitHub → Settings → Developer settings → OAuth Apps → New. Homepage URL `https://www.panda-sarthak.com`; **Authorization callback URL `https://<project-ref>.supabase.co/auth/v1/callback`**. Copy the Client ID and generate a Client Secret.
3. **Supabase → Authentication → Sign In / Providers → GitHub:** enable it and paste the Client ID and Secret. Supabase asks GitHub only for the default `user:email` scope (no repository access).
4. **Supabase → Authentication → URL Configuration:** Site URL `https://www.panda-sarthak.com`; add Redirect URLs `https://www.panda-sarthak.com/auth/github/callback` (and `http://localhost:10000/auth/github/callback` for local testing).
5. **Render:** nothing new is required (`SUPABASE_URL` and `SUPABASE_SERVICE_KEY` already exist). Recommended: `PUBLIC_SITE_URL=https://www.panda-sarthak.com`. Optional: `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` (Cloudflare Turnstile for guests), `DISCUSSION_SESSION_SECRET`, `DISCUSSION_AUTHOR_NAME`. See `.env.example`.

**Security notes:** identity always comes from the Supabase token exchange (never from the browser); the Supabase session is revoked immediately after reading the identity; member cookies are HMAC-signed, `HttpOnly`, `SameSite=Strict`, and revoked server-side on sign-out; every write needs a custom header plus same-origin check (CSRF); comment HTML is rendered on the server from escaped Markdown and checked against a tag/attribute allowlist; guest emails are never sent to browsers except to the admin; guests get a form timer, honeypot, link limit, optional Turnstile, per-IP-hash and global rate limits, and always go through moderation; reserved names and existing GitHub logins cannot be used by guests.

### Tests

- `npm test`: the existing suites plus 132 discussion API checks (file backend + a mock Supabase Auth that enforces PKCE).
- `npm test` also runs `scripts/test-discovery.js`: the blog discovery API suite on the file backend and on a mock PostgREST with injected failures (search × category × tag × page-size matrix, drafts never leaking, featured drafts, interrupted ordering, category clean-up, old backups).
- `npm run test:db` also runs `scripts/test-blog-db.js`: applies the categories migration three times to a Supabase-shaped PostgreSQL, checks grants/RLS/constraints and the two SQL functions, then runs the same discovery suite through PostgREST.
- `npm run test:db`: creates a throwaway PostgreSQL cluster shaped like Supabase (`anon`, `authenticated`, `service_role`, `auth` schema, no default grants), puts PostgREST in front, applies the migrations twice and checks constraints, triggers, RLS, grants and concurrency, then runs the same API suite against it. Needs PostgreSQL binaries (`PG_BIN`) and [PostgREST](https://github.com/PostgREST/postgrest/releases) (`POSTGREST_BIN`); it skips if they are missing.

## Resume PDF sync

`.github/workflows/sync-resume.yml` builds `main.tex` from the `Sarthak_Panda_CV_LaTeX` repo and opens a PR that updates `public/Sarthak_Panda_CV.pdf` whenever the CV source commit changes. It runs every 6 hours and on demand (Actions tab > Sync resume PDF > Run workflow). Requires **Settings > Actions > General > Workflow permissions: Read and write** and **Allow GitHub Actions to create and approve pull requests**.

## 3D fallbacks

The Three.js scenes (stack, interest cards, contact globe) only run when the browser can really draw with hardware WebGL. Otherwise each one has a 2D counterpart (isometric SVG stack plus a readable list of every role and project, animated SVG cards, and a tile grid of contact links). The switch happens when:
- WebGL is missing, software-only (SwiftShader, llvmpipe), or a one-pixel test draw does not render;
- a scene throws, loses its GL context, or a few frames in its canvas is still completely blank;
- `?3d=off` is in the URL. `?3d=on` forces 3D even on software renderers. Both apply to that page view only; nothing is remembered.

The reason is logged to the console as `[3d] using 2D fallback...`.

## Thanks For Visiting!!!

<img width="1200" height="676" alt="HFeCUuaXsAAKRiD" src="https://github.com/user-attachments/assets/570965f0-1532-4d0b-9183-8a503e577512" />

## Preloader & asset caching

`public/preload.js` shows a small themed loader (orbiting rings + progress bar) until the page's load event, web fonts, three.js + every 3D scene (built and drawn for a few frames, so shaders are compiled) and the `/api/github` + `/api/leetcode` responses are all ready, then fades out. It shows instantly on a first visit (never a blank screen), uses a 150 ms grace period on return visits, is skipped only for `?3d=off` (reduced-motion gets a static loader), and releases the page after an 8 s hard cap.

`server.js` rewrites `index.html` so first-party scripts, CSS and three.js carry `?v=<hash>`; versioned URLs are served `immutable` for a year, so repeat visits cost no network. Benchmark: `node scripts/bench-preload.js http://127.0.0.1:3000 5`.
