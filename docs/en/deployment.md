# Deploying the web app to Cloudflare Pages

This publishes the web app only. There is no API or database: progress stays in the learner's browser.

## From your machine

```sh
pnpm install
pnpm dlx wrangler@4 login    # once; opens the browser
pnpm deploy:pages            # builds in static mode, then uploads apps/web/dist
```

The first deploy asks to create the Pages project (`techverse`, set in `wrangler.toml`).

## From a Git repository

In the Cloudflare dashboard, connect the repository to a Pages project with:

| Setting | Value |
|---|---|
| Build command | `pnpm build:static` |
| Build output directory | `apps/web/dist` |
| Environment variable | `NODE_VERSION=24` |

## Notes

- Use `build:static`, not `build`: it switches sync off even when `apps/web/.env.local` sets `VITE_API_URL`.
- Pages serves `index.html` for unknown paths because there is no `404.html` at the top, so deep links work. Never add one there.
- Under `/assets` there is one (`apps/web/public/assets/404.html`), and it has to stay. A tab that was opened before a release asks for files that are gone. Without this page it would get `index.html` with status 200, and keep it as the script for a year.
- When such a file is missing, the app loads the page again by itself, at most once a minute (`apps/web/src/stale.ts`). If that does not help, it shows a message with a button.
- For about a minute after a deploy, Pages can still answer with files of the previous release. If that hits a file the app needs to start, the script in `apps/web/index.html` gets right copies and loads the page again. Check a deploy only after that minute.
- Cache headers are in `apps/web/public/_headers`.
