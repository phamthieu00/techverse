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
- Pages serves `index.html` for unknown paths because there is no `404.html`, so deep links work.
- Cache headers are in `apps/web/public/_headers`.
