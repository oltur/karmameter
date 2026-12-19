const { test, expect } = require('@playwright/test');
const { preparePage, waitForWelcome } = require('../support/app');

test.describe('signed out', () => {
  test('shows the welcome screen instead of the app', async ({ page }) => {
    await preparePage(page);
    await page.goto('/');
    await waitForWelcome(page);

    await expect(page.locator('.welcome-card h1')).toHaveText('Karma Meter');
    await expect(page.locator('.welcome-signin')).toBeVisible();
    // The map must not be rendered at all for a visitor who isn't allowed in.
    await expect(page.locator('.map')).toHaveCount(0);
    await expect(page.locator('.menu')).toHaveCount(0);
  });

  test('explains how to request access, with a working mailto', async ({ page }) => {
    await preparePage(page);
    await page.goto('/');
    await waitForWelcome(page);

    const apply = page.locator('.welcome-apply');
    await expect(apply).toContainText('invite-only');
    const link = apply.locator('a');
    await expect(link).toHaveText('olturua@gmail.com');
    await expect(link).toHaveAttribute('href', /^mailto:olturua@gmail\.com\?subject=/);
  });

  // Guards a real cost regression: Maps billing is triggered per map load, so
  // a signed-out visitor must not cause the library to be fetched at all.
  test('loads no Google Maps resources', async ({ page }) => {
    await preparePage(page, { stubMaps: false });
    await page.goto('/');
    await waitForWelcome(page);
    await page.waitForTimeout(1500);

    const mapsRequests = page.__googleHits.filter((u) => u.includes('maps.googleapis.com'));
    expect(mapsRequests, `unexpected Maps requests:\n${mapsRequests.join('\n')}`).toHaveLength(0);

    const scriptTags = await page.locator('script[src*="maps.googleapis"]').count();
    expect(scriptTags).toBe(0);
    expect(await page.evaluate(() => !!(window.google && window.google.maps))).toBe(false);
  });

  test('rejects an account that is not on the allow-list', async ({ page }) => {
    await preparePage(page);
    await page.goto('/');
    await waitForWelcome(page);

    await page.evaluate(() => window.HomePage.handleOauthToken({ access_token: 'stranger@example.com' }));

    await expect(page.locator('.welcome-error')).toBeVisible();
    await expect(page.locator('.welcome-error')).toContainText('not on the access list');
    // Still signed out: no map, no menu.
    await expect(page.locator('.menu')).toHaveCount(0);
  });
});
