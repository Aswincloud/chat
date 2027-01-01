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
| `chat.js` | Remembers the visitor's conversation between visits, drives the loading / "taking too long" states, shows the unread count in the tab title and plays Chatwoot's alert tone for replies that arrive while the tab is in the background. |
| `404.html` | Served for unknown paths. |
| `_headers` | Security headers for every response (not served itself). |

The Worker serves the repo root, so `.assetsignore` is an **allowlist**:
everything is private unless it is listed there. If you add a file the site
needs, add it to `.assetsignore` (and to the "what the server exposes" tests).

### Standing in for the Chatwoot SDK

The widget is iframed directly rather than through Chatwoot's SDK, so
`chat.js` does the two jobs of the SDK this page needs:

- **Start-up handshake.** Inside an iframe the widget announces `loaded` and
  then waits for a `config-set` message from its embedder before it loads the
  visitor's earlier messages and the agents' availability. `chat.js` sends it
  (and `toggle-open`, since the chat is always open here).
- **Page context.** It tells the widget which page the visitor is on
  (`change-url`, origin and path only). Agents see it on the conversation as
  "initiated from", and Chatwoot campaigns that target this URL can run.
- **Returning visitors.** It stores the conversation token the widget
  announces (in `localStorage`, key `cw_conversation`) and passes it back on
  the next visit. Without it every page load would start a new, empty
  conversation.
- **Back into the conversation.** A visitor who comes back with a saved
  conversation is taken straight to it instead of the widget's home screen.
  The widget has no "history loaded" signal, so `chat.js` repeats
  `toggle-open` a few times over the first seconds and stops as soon as the
  visitor clicks or tabs into the widget.

### Light and dark

The widget follows the visitor's light/dark preference (`darkMode: 'auto'` in
`chat.js`). The page around it (loading screen, safe-area padding, browser
`theme-color`) uses the widget's own background colours so nothing flashes
while it loads; if a Chatwoot upgrade changes them, update `--page-bg` in
`index.html` and `404.html`. To force one look, set `darkMode` to `'light'`
or `'dark'` and make the page colours match.

## Development

```sh
npm ci
npm run dev        # http://127.0.0.1:8787
npm run test:e2e   # Playwright smoke tests against a local `wrangler dev`
```

The tests are hermetic: every request that is not for the local server
(including the Chatwoot widget) is answered by a stub.

`package.json` has an `overrides` entry for `ws`: wrangler's local server
(miniflare) pins an exact `ws` version that has a published advisory, and the
override moves it to the patched release. It only affects local development
and CI; remove it once wrangler ships a fixed `ws` itself (`npm audit` stays
clean without it).
