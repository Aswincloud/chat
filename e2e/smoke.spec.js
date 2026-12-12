/**
 * @file e2e/smoke.spec.js
 * @description Hermetic smoke tests for the chat page. The page is a single
 * full-viewport iframe pointing at the self-hosted Chatwoot widget; the
 * widget itself is a third party, so every non-local request is answered
 * with a local stub and the tests only check our own page.
 */
import { test as base, expect } from '@playwright/test';

const WIDGET_SRC = 'https://support.aswincloud.com/widget?website_token=A2f18JGY7uLahTifqxi74Ncd';

// Stub every request that does not go to the local server, and collect
// console errors, uncaught exceptions and failed/4xx/5xx same-origin requests.
const test = base.extend({
  external: async ({}, use) => { await use([]); },
  page: async ({ page, baseURL, external }, use) => {
    const origin = new URL(baseURL).origin;
    const isLocal = (url) => url.startsWith(`${origin}/`);
    const problems = [];

    await page.route('**/*', (route) => {
      const req = route.request();
      if (isLocal(req.url())) return route.continue();
      external.push(req.url());
      if (req.resourceType() === 'document') {
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stub</title>' });
      }
      return route.fulfill({ status: 204, body: '' });
    });
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => {
      if (isLocal(r.url())) problems.push(`request failed: ${r.url()} (${r.failure()?.errorText})`);
    });
    page.on('response', (r) => {
      if (isLocal(r.url()) && r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
    });

    await use(page);
    expect(problems, 'console errors / failed same-origin requests').toEqual([]);
  },
});

test('page loads with 200 and the right title', async ({ page }) => {
  const resp = await page.goto('/');
  expect(resp?.status()).toBe(200);
  await expect(page).toHaveTitle('AswinCloud Support');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('chat iframe points at the Chatwoot widget and fills the viewport', async ({ page, external }) => {
  await page.goto('/');
  const frame = page.locator('iframe');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute('src', WIDGET_SRC);
  await expect(frame).toHaveAttribute('title', /chat/i);
  await expect(frame).toHaveAttribute('allow', /microphone/);

  // The iframe navigation was attempted, and answered by our stub rather
  // than the real Chatwoot server.
  await expect.poll(() => external.some((u) => u.startsWith('https://support.aswincloud.com/widget'))).toBe(true);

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
    await expect(page.locator('iframe')).toBeVisible();
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    const box = await page.locator('iframe').boundingBox();
    expect(Math.round(box.width)).toBe(375);
  });
});
