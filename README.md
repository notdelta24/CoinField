# Coinfield — Cloudflare Workers edition

Coinfield identifies a coin from one or two photos with Gemini, searches Numista for the catalog type, and lets the user confirm the exact year and mint. It displays Numista catalog facts, grade estimates and auction records, an optional SoldComps search of completed eBay sales, and an indicative precious-metal melt baseline when the composition and spot quote support one. No demo data or condition multipliers are used.

This is the same vanilla JavaScript frontend and Worker API as the original Site. The Cloudflare configuration serves the Vite-built frontend and the backend Worker from one deployment. It does not depend on ChatGPT Sites.

## Requirements

- Node.js 20.19+ and npm
- A Cloudflare account for deployment
- Gemini, Numista, and SoldComps API keys for the corresponding live features

## Install and verify

From this directory:

```bash
npm ci
npm run build
npm test
```

`npm run build` writes the static site to `dist/client/`. Wrangler bundles `worker/index.js` when it starts or deploys. All existing API routes are in that Worker: `/api/status`, `/api/identify`, `/api/search`, `/api/type`, `/api/prices`, and `/api/comps`.

## Local development

Copy `.env.example` to `.env` and fill in your keys. The file is ignored by Git and must stay private. `GEMINI_MODEL` is optional and defaults to `gemini-3.6-flash`.

```bash
cp .env.example .env
npm run dev
```

Open `http://localhost:5173`. This uses Vite and the included Node bridge to run the same Worker route handler locally. To test Cloudflare's actual Worker and static asset routing, run `npm run dev:worker` after creating `.env`, then open the address printed by Wrangler. Use either `.env` or `.dev.vars` for Wrangler local secrets, not both.

API keys stay on the server. Do not put them in `src/`, `index.html`, `wrangler.jsonc`, or variables prefixed with `VITE_`.

## Deploy to Cloudflare Workers

1. Run `npm ci`, `npm run build`, and `npm test`.
2. Log in with `npx wrangler login` (or configure your own Cloudflare API token in your shell).
3. Review the `name` in `wrangler.jsonc` and choose a unique Worker name if needed. The config uses `assets.run_worker_first: ["/api/*"]` so API requests reach the Worker; static assets are served from `dist/client/`.
4. Run `npx wrangler deploy` once to create the Worker. It will initially show services as unconfigured until secrets are set.
5. Add secrets using `npx wrangler secret put GEMINI_API_KEY`, `npx wrangler secret put NUMISTA_API_KEY`, and `npx wrangler secret put SOLDCOMPS_API_KEY`. Paste each value at the prompt. These commands are for the Worker name in `wrangler.jsonc` and do not place keys in the repository.
6. Run `npm run deploy` to rebuild and deploy the complete frontend and backend together. Visit the URL Wrangler prints and check `/api/status` for `gemini`, `numista`, and `soldComps` all `true`.

To override the Gemini model, set `GEMINI_MODEL` as a Cloudflare Worker variable in the dashboard or with `npx wrangler secret put GEMINI_MODEL`. The default requires no setting. Do not copy the previous Sites `.openai/hosting.json`; it refers to the old hosting project and is excluded here.

**Access control:** The old Site's owner-only access policy does not transfer with its source code. A `workers.dev` deployment is reachable by anyone with the address unless you configure Cloudflare Access or another access control on your Cloudflare domain. Restrict access before using the deployment as a private site; API keys being server-side does not make the URL private. This export does not deploy or change the old Site.

## Source map

| Path | Purpose |
| --- | --- |
| `index.html`, `src/main.js`, `src/*.css` | Existing frontend and visual design |
| `worker/index.js` | Gemini, Numista, Gold API, SoldComps; all API routes and pricing safeguards |
| `wrangler.jsonc` | Cloudflare Worker entrypoint and static asset routing |
| `scripts/prepare-build.mjs` | Clean Vite output before a build |
| `scripts/dev-server.mjs` | Local Vite and Worker API bridge |
| `tests/workflow.test.js` | Existing integration contract and filtering tests |
| `.env.example` | Names of server-side configuration values, without keys |

## Data interpretation

Gemini suggests a type from the design, color, legends, date, and mintmark. It cannot authenticate metal, varieties, or grade from photos. The user confirms a Numista type and exact issue. Numista supplies dimensions, composition, weight, mintage, catalog references, grade estimates, and available auction records. An exceptional off-metal or very low-mintage issue suppresses misleading ordinary grade estimates; its actual auction records remain visible individually.

SoldComps runs only when the user requests a precise grade. It searches up to 40 recent completed eBay sales and rejects replicas, obvious wrong-year/mint/metal listings, undisclosed Best Offers, and non-comparable grades. The title-based checks cannot verify seller claims or coin authenticity. Outlier filtering applies to groups of at least five; an average is shown only with at least three retained comparable records. Exceptional issues never receive an automated eBay average. Shipping is shown separately. A supported silver or gold composition may also show a current Gold API melt baseline; it is not a coin sale price.

If a provider fails or returns no usable data, Coinfield reports that state rather than substituting a fabricated estimate. Photos are resized in the browser before submission, sent through the Worker to Gemini with `store: false`, and are not persisted by the application. Numista images are loaded from Numista's domains with their source credit. No market result is persistently cached.
