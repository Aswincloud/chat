/**
 * @file e2e/smoke.spec.js
 * @description Hermetic smoke tests for the chat page. The page is a single
 * full-viewport iframe pointing at the self-hosted Chatwoot widget; the
 * widget itself is a third party, so every non-local request is answered
 * with a local stub and the tests only check our own page.
 */
import { test as base, expect } from '@playwright/test';

const WIDGET_SRC = 'https://support.aswincloud.com/widget?website_token=A2f18JGY7uLahTifqxi74Ncd';

const WIDGET_ORIGIN = 'https://support.aswincloud.com';
// Shaped like a Chatwoot conversation token (three dot-separated segments),
// but obviously not a real one.
const TOKEN = 'test-header.test-payload.test-signature';
const TOKEN_2 = 'test-header.test-payload.second-signature';

// What the stubbed widget document does once it has loaded. The real widget
// announces itself to its parent with a "chatwoot-widget:"-prefixed message.
// It also records what the page sends back, as window.received.
const widgetStub = (messages) => `<!doctype html><title>stub</title><script>
  window.received = [];
  addEventListener('message', (e) => { if (e.source === parent) window.received.push(e.data); });
  for (const m of ${JSON.stringify(messages)}) parent.postMessage('chatwoot-widget:' + JSON.stringify(m), '*');
</script>`;
const loaded = (authToken = TOKEN) => ({ event: 'loaded', config: { authToken } });

// Stub every request that does not go to the local server, and collect
// console errors, uncaught exceptions and failed/4xx/5xx same-origin requests.
const test = base.extend({
  // Messages the stubbed widget posts to the page; override with test.use().
  // (Wrapped in an object: Playwright reads a bare [a, b] array as a tuple.)
  widget: [{ messages: [loaded()] }, { option: true }],
  external: async ({}, use) => { await use([]); },
  // Same-origin paths a test makes fail on purpose.
  broken: [[], { option: true }],
  page: async ({ page, baseURL, external, widget, broken }, use) => {
    const origin = new URL(baseURL).origin;
    const isLocal = (url) => url.startsWith(`${origin}/`);
    const problems = [];

    await page.route('**/*', (route) => {
      const req = route.request();
      if (isLocal(req.url())) {
        return broken.includes(new URL(req.url()).pathname) ? route.abort() : route.continue();
      }
      external.push(req.url());
      if (req.resourceType() === 'document') {
        return route.fulfill({ status: 200, contentType: 'text/html', body: widgetStub(widget.messages) });
      }
      return route.fulfill({ status: 204, body: '' });
    });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      // The browser's own report of a request a test broke on purpose.
      if (broken.length && m.text().startsWith('Failed to load resource')) return;
      problems.push(`console.error: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => {
      if (isLocal(r.url()) && !broken.includes(new URL(r.url()).pathname)) problems.push(`request failed: ${r.url()} (${r.failure()?.errorText})`);
    });
    page.on('response', (r) => {
      if (isLocal(r.url()) && r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
    });

    await use(page);
    expect(problems, 'console errors / failed same-origin requests').toEqual([]);
  },
});

// The messages the page has posted to the (stubbed) widget, parsed.
const receivedByWidget = async (page, count) => {
  await expect(page.locator('#chat')).toHaveClass(/is-ready/);
  const widget = page.frames().find((f) => f.url().startsWith(`${WIDGET_ORIGIN}/widget`));
  expect(widget).toBeTruthy();
  await expect.poll(() => widget.evaluate(() => window.received.length)).toBe(count);
  return (await widget.evaluate(() => window.received)).map((data) => {
    expect(data.startsWith('chatwoot-widget:')).toBe(true);
    return JSON.parse(data.slice('chatwoot-widget:'.length));
  });
};

const savedToken = (page) => page.evaluate(() => localStorage.getItem('cw_conversation'));

test('page loads with 200 and the right title', async ({ page }) => {
  const resp = await page.goto('/');
  expect(resp?.status()).toBe(200);
  await expect(page).toHaveTitle('AswinCloud Support');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('the page describes itself for link previews', async ({ page }) => {
  await page.goto('/');
  const og = (name) => page.locator(`meta[property="og:${name}"]`);
  await expect(og('title')).toHaveAttribute('content', 'AswinCloud Support');
  await expect(og('description')).toHaveAttribute('content', /chat/i);
  await expect(og('url')).toHaveAttribute('content', 'https://chat.aswincloud.com/');
  await expect(og('image')).toHaveAttribute('content', /^https:\/\/www\.aswincloud\.com\//);
});

test('chat iframe points at the Chatwoot widget and fills the viewport', async ({ page, external }) => {
  await page.goto('/');
  const frame = page.locator('#chat');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute('src', WIDGET_SRC);
  await expect(frame).toHaveAttribute('title', /chat/i);
  await expect(frame).toHaveAttribute('allow', /microphone/);

  // The iframe navigation was attempted, and answered by our stub rather
  // than the real Chatwoot server.
  await expect.poll(() => external.some((u) => u.startsWith(`${WIDGET_ORIGIN}/widget`))).toBe(true);

  const box = await frame.boundingBox();
  const vp = page.viewportSize();
  expect(box).not.toBeNull();
  expect(Math.round(box.width)).toBe(vp.width);
  expect(Math.round(box.height)).toBe(vp.height);
});

test.describe('mobile viewport', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('layout does not overflow horizontally', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#chat')).toBeVisible();
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    const box = await page.locator('#chat').boundingBox();
    expect(Math.round(box.width)).toBe(375);
  });
});

test.describe('loading state', () => {
  test('the loading indicator gives way to the widget once it reports in', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);
    await expect(page.locator('#status')).toBeHidden();
    await expect(page.locator('#trouble')).toBeHidden();
  });

  test('a widget that has reported in is never followed by a reload prompt', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);
    await expect(page.locator('#status')).toBeHidden();
    await page.clock.fastForward(60_000);
    await expect(page.locator('#trouble')).toBeHidden();
  });

  test.describe('when the widget never reports in', () => {
    test.use({ widget: { messages: [] } });

    test('a loading indicator is shown, then a reload prompt', async ({ page }) => {
      await page.clock.install();
      await page.goto('/');
      await expect(page.locator('#status')).toBeVisible();
      await expect(page.locator('#status')).toHaveText(/loading chat/i);
      await expect(page.locator('#trouble')).toBeHidden();

      await page.clock.fastForward(20_000);
      await expect(page.locator('#trouble')).toBeVisible();
      await expect(page.locator('#status')).toBeHidden();
      await expect(page.locator('#trouble')).toContainText(/taking longer than usual/i);
      await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();

      await page.getByRole('button', { name: 'Dismiss' }).click();
      await expect(page.locator('#trouble')).toBeHidden();
    });

    // What loaded is then not the widget (an error page, say): no reason to
    // make the visitor wait out the full timeout.
    test('the reload prompt comes sooner once the frame has finished loading', async ({ page }) => {
      await page.clock.install();
      await page.goto('/');
      await expect(page.locator('#chat')).toHaveClass(/is-ready/);
      await expect(page.locator('#trouble')).toBeHidden();

      await page.clock.fastForward(6_000);
      await expect(page.locator('#trouble')).toBeVisible();
      await expect(page.locator('#trouble')).toContainText(/taking longer than usual/i);
    });
  });
});

test('the page completes the widget start-up handshake', async ({ page }) => {
  await page.goto('/');
  // Without "config-set" the real widget never loads earlier messages.
  const received = await receivedByWidget(page, 3);
  expect(received[0]).toMatchObject({
    event: 'config-set',
    hideMessageBubble: false,
    showPopoutButton: false,
    darkMode: 'auto',
  });
  expect(received[1].event).toBe('change-url');
  expect(received[2]).toEqual({ event: 'toggle-open', isOpen: true });
});

test('the widget is told which page the visitor is on, without the query string', async ({ page, baseURL }) => {
  await page.goto('/?utm_source=test&ref=somewhere#section');
  const received = await receivedByWidget(page, 3);
  const { origin, host } = new URL(baseURL);
  expect(received[1]).toEqual({ event: 'change-url', referrerURL: `${origin}/`, referrerHost: host });
});

test.describe('colour scheme', () => {
  // The widget's own backgrounds, so the loading screen does not flash.
  for (const [colorScheme, background] of [
    ['light', 'rgb(249, 249, 251)'],
    ['dark', 'rgb(23, 23, 26)'],
  ]) {
    test.describe(colorScheme, () => {
      test.use({ colorScheme });

      test(`the page around the widget is ${colorScheme}`, async ({ page }) => {
        await page.goto('/');
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(background);
      });
    });
  }
});

test.describe('connection trouble while the widget is loading', () => {
  test.use({ widget: { messages: [] } });

  const widgetLoads = (external) => external.filter((u) => u.startsWith(`${WIDGET_ORIGIN}/widget`)).length;

  test('says the visitor is offline, and loads the widget once back online', async ({ page, external, widget }) => {
    await page.goto('/');
    await expect.poll(() => widgetLoads(external)).toBe(1);
    await expect(page.locator('#trouble')).toBeHidden();

    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.locator('#trouble')).toBeVisible();
    await expect(page.locator('#trouble')).toContainText(/offline/i);
    await expect(page.locator('#status')).toBeHidden();

    // The connection is back: this time the widget answers.
    widget.messages.push(loaded());
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => widgetLoads(external)).toBe(2);
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);
    await expect(page.locator('#trouble')).toBeHidden();
    await expect.poll(() => savedToken(page)).toBe(TOKEN);
  });
});

test.describe('connection blips once the widget is up', () => {
  test('do not reload the widget or show a prompt', async ({ page, external }) => {
    await page.goto('/');
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
    });
    await expect(page.locator('#trouble')).toBeHidden();
    expect(external.filter((u) => u.startsWith(`${WIDGET_ORIGIN}/widget`))).toHaveLength(1);
  });
});

test.describe('returning visitors', () => {
  test('the conversation token is remembered and sent back on the next visit', async ({ page }) => {
    await page.goto('/');
    await expect.poll(() => savedToken(page)).toBe(TOKEN);

    await page.reload();
    const src = await page.locator('#chat').getAttribute('src');
    const url = new URL(src);
    expect(url.origin + url.pathname).toBe(`${WIDGET_ORIGIN}/widget`);
    expect(url.searchParams.get('website_token')).toBe(new URL(WIDGET_SRC).searchParams.get('website_token'));
    expect(url.searchParams.get('cw_conversation')).toBe(TOKEN);
  });

  test.describe('resuming the conversation', () => {
    const toggleOpen = { event: 'toggle-open', isOpen: true };
    const returning = (page) => page.addInitScript((token) => localStorage.setItem('cw_conversation', token), TOKEN);

    // The widget only jumps into the conversation on "toggle-open" once the
    // earlier messages are in, so the page repeats it while they load.
    test('a returning visitor is taken back into their conversation', async ({ page }) => {
      await page.clock.install();
      await returning(page);
      await page.goto('/');
      await receivedByWidget(page, 3);
      await page.clock.fastForward(10_000);
      const received = await receivedByWidget(page, 8);
      expect(received.slice(3)).toEqual(Array(5).fill(toggleOpen));
    });

    test('stops once the visitor starts using the widget', async ({ page }) => {
      await page.clock.install();
      await returning(page);
      await page.goto('/');
      await receivedByWidget(page, 3);
      await page.frameLocator('#chat').locator('html').click();
      await page.clock.fastForward(10_000);
      await page.clock.resume();
      await page.waitForTimeout(200);
      await receivedByWidget(page, 3);
    });

    test('a first-time visitor is left on the home screen', async ({ page }) => {
      await page.clock.install();
      await page.goto('/');
      await receivedByWidget(page, 3);
      await page.clock.fastForward(10_000);
      await page.clock.resume();
      await page.waitForTimeout(200);
      await receivedByWidget(page, 3);
    });
  });

  test.describe('token refresh', () => {
    test.use({
      widget: { messages: [loaded(), { event: 'setAuthCookie', data: { widgetAuthToken: TOKEN_2 } }] },
    });

    test('a refreshed token replaces the saved one', async ({ page }) => {
      await page.goto('/');
      await expect.poll(() => savedToken(page)).toBe(TOKEN_2);
    });
  });

  test.describe('malformed token', () => {
    test.use({ widget: { messages: [loaded('not a token <b>')] } });

    test('a value that is not token-shaped is not saved', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('#chat')).toHaveClass(/is-ready/);
      expect(await savedToken(page)).toBeNull();
    });
  });

  test.describe('untrusted senders', () => {
    test.use({ widget: { messages: [] } });

    test('messages that do not come from the widget frame are ignored', async ({ page }) => {
      await page.goto('/');
      await page.evaluate((token) => {
        const data = 'chatwoot-widget:' + JSON.stringify({ event: 'loaded', config: { authToken: token } });
        window.postMessage(data, '*');
        return new Promise((resolve) => setTimeout(resolve, 100));
      }, TOKEN);
      expect(await savedToken(page)).toBeNull();
      await expect(page.locator('#status')).toBeVisible();
    });

    test('a malformed saved value is not sent to the widget', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('cw_conversation', 'x&website_token=other'));
      await page.goto('/');
      await expect(page.locator('#chat')).toHaveAttribute('src', WIDGET_SRC);
    });
  });
});

test.describe('unread messages', () => {
  test.use({
    widget: { messages: [loaded(), { event: 'handleNotificationDot', unreadMessageCount: 3 }] },
  });

  test('the unread count is shown in the tab title', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('(3) AswinCloud Support');
  });
});

test.describe('replies while the tab is in the background', () => {
  const widgetFrame = (page) => page.frames().find((f) => f.url().startsWith(`${WIDGET_ORIGIN}/widget`));
  // What the widget posts for every reply from an agent.
  const agentReplies = (page) =>
    widgetFrame(page).evaluate(() => parent.postMessage('chatwoot-widget:' + JSON.stringify({ event: 'playAudio' }), '*'));
  const setHidden = (page, hidden) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);

  // Record what the page tries to play instead of playing it (the stubbed
  // "sound" is an empty response).
  const recordPlayback = (page) =>
    page.addInitScript(() => {
      window.played = [];
      HTMLMediaElement.prototype.play = function () {
        window.played.push(this.src);
        return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
      };
    });
  const played = (page) => page.evaluate(() => window.played);

  test('play the alert sound, replies in a visible tab do not', async ({ page }) => {
    await recordPlayback(page);
    await page.goto('/');
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);

    await agentReplies(page);
    await setHidden(page, true);
    await agentReplies(page);
    // A browser refusing to play (no interaction yet) must not break the badge.
    await expect(page).toHaveTitle('(1) AswinCloud Support');
    expect(await played(page)).toEqual([`${WIDGET_ORIGIN}/audio/widget/ding.mp3`]);
  });

  test('are counted in the tab title until the visitor comes back', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);

    // Visible tab: the visitor is looking at the chat, nothing to flag.
    await agentReplies(page);
    await expect(page).toHaveTitle('AswinCloud Support');

    await setHidden(page, true);
    await agentReplies(page);
    await agentReplies(page);
    await expect(page).toHaveTitle('(2) AswinCloud Support');

    await setHidden(page, false);
    await expect(page).toHaveTitle('AswinCloud Support');
  });
});

test.describe('when chat.js cannot be fetched', () => {
  test.use({ broken: ['/chat.js'] });

  test('the widget is still shown, without a never-ending loading indicator', async ({ page }) => {
    // Chromium logs the failed script as a console error; that one is expected.
    const resp = await page.goto('/');
    expect(resp?.status()).toBe(200);
    await expect(page.locator('#chat')).toHaveAttribute('src', WIDGET_SRC);
    await expect(page.locator('#chat')).toHaveClass(/is-ready/);
    await expect(page.locator('#status')).toBeHidden();
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the widget is still embedded', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('noscript iframe')).toHaveAttribute('src', WIDGET_SRC);
  });

  // The script-driven frame and the loading indicator must not take up the
  // screen (they used to push the fallback below the fold).
  test('the fallback widget fills the viewport, with no loading indicator', async ({ page }) => {
    await page.goto('/');
    const box = await page.locator('noscript iframe').boundingBox();
    const vp = page.viewportSize();
    expect(box).toMatchObject({ x: 0, y: 0, width: vp.width, height: vp.height });
    await expect(page.locator('#status')).toBeHidden();
    await expect(page.locator('#chat')).toBeHidden();
  });
});

// These use the API client rather than a page, so the 404s are not picked up
// by the "no failed same-origin requests" check above.
test.describe('what the server exposes', () => {
  // Keep in sync with the allowlist in .assetsignore.
  const SERVED = ['/', '/chat.js'];
  const PRIVATE = [
    '/.git/HEAD',
    '/.git/config',
    '/.github/CODEOWNERS',
    '/.github/workflows/e2e.yml',
    '/.gitignore',
    '/.assetsignore',
    '/_headers',
    '/README.md',
    '/LICENSE',
    '/wrangler.jsonc',
    '/package.json',
    '/package-lock.json',
    '/playwright.config.js',
    '/e2e/smoke.spec.js',
    '/node_modules/wrangler/package.json',
  ];

  for (const path of SERVED) {
    test(`${path} is served`, async ({ request }) => {
      expect((await request.get(path)).status()).toBe(200);
    });
  }

  for (const path of PRIVATE) {
    test(`${path} is not served`, async ({ request }) => {
      expect((await request.get(path)).status()).toBe(404);
    });
  }

  test('unknown paths get a friendly 404 page', async ({ request }) => {
    const resp = await request.get('/no-such-page', { headers: { accept: 'text/html' } });
    expect(resp.status()).toBe(404);
    expect(resp.headers()['content-type']).toContain('text/html');
    const body = await resp.text();
    expect(body).toContain('Page not found');
    expect(body).toContain('href="/"');
  });

  test('responses carry the security headers', async ({ request }) => {
    const headers = (await request.get('/')).headers();
    const csp = headers['content-security-policy'];
    expect(csp).toContain("frame-ancestors 'self' https://aswincloud.com https://*.aswincloud.com;");
    expect(csp).toContain(`frame-src ${WIDGET_ORIGIN};`);
    expect(csp).toContain(`media-src ${WIDGET_ORIGIN};`);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    // The widget needs these; they must stay delegated to it.
    expect(headers['permissions-policy']).toContain(`microphone=(self "${WIDGET_ORIGIN}")`);
    expect(headers['permissions-policy']).toContain(`camera=(self "${WIDGET_ORIGIN}")`);
  });
});
