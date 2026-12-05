# Sarthak Panda: Interactive Portfolio

Minimalist dark-mode developer portfolio with an animated interactive 3D graph background, live GitHub contribution heatmap and commit feed, interactive C++/shell terminal, profile photo, bundled CV PDF, and an owner-only editable Blog section.

## Project Structure
- `Dockerfile`: Lightweight Node 20 Alpine image (zero external npm dependencies).
- `render.yaml`: Render Blueprint for 1-click Docker Web Service deployment.
- `server.js`: Static file server, cached `/api/github` proxy, signed HttpOnly admin auth, and `/api/blogs` CRUD API.
- `seed/blogs.json` & `data/blogs.json`: Starter blog posts and runtime JSON store.
- `public/`: `index.html`, `styles.css`, `app.js`, `profile.jpg`, and `Sarthak_Panda_CV.pdf`.

## Blog Authoring (Owner Edit, Visitors Read-Only)
- Visitors can browse and read all blog posts, with no edit or delete UI.
- Click the **Owner** lock button in the Blog section header and enter your `BLOG_ADMIN_PASSWORD`.
- Once unlocked, you can create, edit (with live Markdown preview), delete, or export posts as `blogs.json`.
- All write endpoints (`POST`, `PUT`, `DELETE` under `/api/blogs`) require a valid server-signed `HttpOnly` session cookie and return `401 Unauthorized` to visitors.

## Run Locally with Docker
```bash
docker build -t sarthak-portfolio .
docker run -p 10000:10000 -e BLOG_ADMIN_PASSWORD=your-secret-passphrase sarthak-portfolio
```
Open `http://localhost:10000`.

## Deploy on Render
1. Push the `sarthak-panda-portfolio` folder to a GitHub repository.
2. In Render Dashboard, click **New + > Blueprint** (uses `render.yaml`) or **New + > Web Service** with **Runtime: Docker**.
3. Set `BLOG_ADMIN_PASSWORD` in Render Environment Variables (required to protect blog editing).
4. **Persisting blog posts across redeploys:**
   - **Paid / Disk plan:** Attach a Render Persistent Disk mounted at `/var/data` and set `DATA_DIR=/var/data`.
   - **Free plan:** After writing or editing posts in the UI, click **Export JSON** and commit the downloaded `blogs.json` into `data/blogs.json` (and `seed/blogs.json`) in your repo so posts survive container restarts.
5. *(Optional)* Add `GITHUB_TOKEN` in Render to raise the GitHub API rate limit from 60 to 5,000 requests/hour.
