# SocialPulse AI (Phase 1, static)

Light-theme news workspace: manual news entry, keyword classification against 45 Hindi topics + custom topics, dashboard, topic manager.

**Current limits:** static site, no backend. Data is saved in each visitor's browser (localStorage) only: not shared, not backed up. No RSS, Meta, X or AI integrations yet. Do not put secrets in this project.

## Run locally
Open `public/index.html` in a browser, or run `npx serve public`.

## Deploy: GitHub + Vercel
1. Create an empty GitHub repo, then in this folder:
   `git init && git add . && git commit -m "Phase 1" && git branch -M main`
   `git remote add origin https://github.com/<you>/socialpulse.git && git push -u origin main`
2. vercel.com > Add New > Project > import the repo.
3. Framework preset: **Other**. Leave the build command empty. Output directory: `public` (also set in vercel.json). Deploy.
Every push to `main` redeploys.

## Next phase (needs a backend)
Shared data, logins, roles, RSS fetching, encrypted API keys and scheduled jobs need a database (e.g. Supabase) plus server routes. That is the Next.js build and is not included here.
