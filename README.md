# Sarthak Panda: Interactive Portfolio

Minimalist dark-mode developer portfolio with an animated interactive 3D graph background, live GitHub contribution heatmap and commit feed, interactive C++/shell terminal, profile photo, bundled CV PDF, and a Markdown + LaTeX blog with an authenticated admin editor.

## Project Structure
- `Dockerfile`: Lightweight Node 20 Alpine image (zero external npm dependencies).
- `render.yaml`: Render Blueprint for 1-click Docker Web Service deployment.
- `server.js`: Static file server, cached `/api/github` proxy, signed HttpOnly admin auth, and `/api/blogs` CRUD API.
- `seed/blogs.json` & `data/blogs.json`: Starter blog posts and runtime JSON store.
- `public/`: `index.html`, `styles.css`, `app.js`, `profile.jpg`, and `Sarthak_Panda_CV.pdf`.

## Immersive 3D (`public/immersive.js`)
- **Exploded stack** (`#stack`): isometric User Space / Kernel / Network / Hardware layers that open up on scroll. Each layer animates a piece of the real work (app tiles, gang-scheduler run-queue, blk-mq lanes, TCP packets, CPU cores + CUDA SMs). Hover or click a label to focus a layer.
- **Four live cards** (`#interests`): CPU package with LGA pin field, CUDA grid launch (image -> blocks -> SMs), network topology, neural / MCP pipeline.
- Everything is procedural (no external models or textures). Three.js r170 is vendored in `public/vendor/three/`, so CSP stays `script-src 'self'`; it loads only when the sections near the viewport, renders on a single shared loop, pauses off-screen, honours `prefers-reduced-motion`, and falls back cleanly without WebGL.
- To swap in your own photo or GLB later, replace the relevant `build*` function in `immersive.js`.

## Blog (`/blog`) and Admin (`/admin`)
- The blog lives on its own pages: `/blog` (search + tag filter) and `/blog/<slug>` (article with table of contents). It is no longer part of the landing page.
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
4. **Persisting blog posts across redeploys:**
   - **Paid / Disk plan:** Attach a Render Persistent Disk mounted at `/var/data` and set `DATA_DIR=/var/data`.
   - **Free plan:** After writing or editing posts in the UI, use **Export backup** and commit the downloaded `blogs.json` into `data/blogs.json`; commit uploaded images into `data/uploads/` too. Without a disk, anything created in the UI is lost on restart.
5. *(Optional)* Add `GITHUB_TOKEN` in Render to raise the GitHub API rate limit from 60 to 5,000 requests/hour.
