# chat.aswincloud.com

A standalone full-viewport chat page that iframes the self-hosted Chatwoot
widget at `support.aswincloud.com`. Lets visitors land on
`chat.aswincloud.com` and start a conversation immediately, without any
portfolio chrome.

## Deployment

Deployed as a Cloudflare Worker with static assets (`wrangler.jsonc`).
Pushes to `main` auto-deploy. There is no build step.

## What is in the site

| File | Purpose |
| --- | --- |
| `index.html` | The page: loading indicator plus the widget iframe. |
| `chat.js` | Remembers the visitor's conversation between visits, drives the loading / "taking too long" states and shows the unread count in the tab title. |
| `404.html` | Served for unknown paths. |
| `_headers` | Security headers for every response (not served itself). |

The Worker serves the repo root, so `.assetsignore` is an **allowlist**:
everything is private unless it is listed there. If you add a file the site
needs, add it to `.assetsignore` (and to the "what the server exposes" tests).

### Returning visitors

The widget is iframed directly rather than through Chatwoot's SDK, so
`chat.js` does the one job of the SDK this page needs: it stores the
conversation token the widget announces (in `localStorage`, key
`cw_conversation`) and passes it back on the next visit. Without it every
page load would start a new, empty conversation.

## Development

```sh
npm ci
npm run dev        # http://127.0.0.1:8787
npm run test:e2e   # Playwright smoke tests against a local `wrangler dev`
```

The tests are hermetic: every request that is not for the local server
(including the Chatwoot widget) is answered by a stub.
