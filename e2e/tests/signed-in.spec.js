const { test, expect } = require('@playwright/test');
const {
  preparePage, waitForWelcome, signInAndWait, openMenu, ADMIN_EMAIL,
} = require('../support/app');

test.describe('signed in', () => {
  test.beforeEach(async ({ page }) => {
    await preparePage(page);
    await page.goto('/');
    await waitForWelcome(page);
  });

  test('replaces the welcome screen with the map UI', async ({ page }) => {
    await signInAndWait(page);
    await expect(page.locator('.welcome-screen')).toHaveCount(0);
    await expect(page.locator('.map')).toBeVisible();
    expect(await page.evaluate(() => window.__mapsStub.mapsConstructed)).toBeGreaterThan(0);
  });

  test('opens the map with the vector Map ID so 3D buildings can render', async ({ page }) => {
    await signInAndWait(page);
    const opts = await page.evaluate(() => window.__mapsStub.lastMapOptions);
    // AdvancedMarkerElement renders nothing without a Map ID, so an empty one
    // would silently remove every marker - worth asserting explicitly.
    expect(opts.mapId, 'map must be created with a Map ID').toBeTruthy();
  });

  test('menu shows the signed-in account and the search controls', async ({ page }) => {
    await signInAndWait(page);
    await openMenu(page);

    await expect(page.locator('.main-menu-paper')).toBeVisible();
    await expect(page.locator('.geocoder')).toBeVisible();
    await expect(page.locator('.places-category')).toBeVisible();
    await expect(page.locator('.slider-value')).toHaveText(/km|m$/);
    // Sign-in lives on the welcome screen now; a "Log in" row here would be dead.
    await expect(page.locator('.main-menu-paper')).not.toContainText('Log in');
  });

  test('address field keeps focus while typing', async ({ page }) => {
    // Regression guard: material-ui's Menu resets focusIndex on every prop
    // change and re-focuses its first row, which stole focus after each
    // keystroke until disableAutoFocus was set.
    await signInAndWait(page);
    await openMenu(page);

    const input = page.locator('.geocoder input');
    await input.click();
    await input.type('Amsterdam', { delay: 40 });

    await expect(input).toHaveValue('Amsterdam');
    expect(await page.evaluate(() => document.activeElement === document.querySelector('.geocoder input'))).toBe(true);
  });

  test('Admin item appears for an admin and opens the account list', async ({ page }) => {
    await signInAndWait(page, ADMIN_EMAIL);
    await openMenu(page);

    await page.click('text=Admin');
    await expect(page.locator('.overlay-card')).toBeVisible();
    await expect(page.locator('.overlay-head h2')).toHaveText('Admin');

    const emails = page.locator('.admin-email');
    await expect(emails.first()).toBeVisible();
    await expect(page.locator('.admin-users')).toContainText(ADMIN_EMAIL);
    // Own row must not be self-removable.
    const ownRow = page.locator('.admin-user', { hasText: ADMIN_EMAIL });
    await expect(ownRow.locator('.admin-remove')).toBeDisabled();
  });

  test('an admin can add and remove an account through the UI', async ({ page }) => {
    await signInAndWait(page, ADMIN_EMAIL);
    await openMenu(page);
    await page.click('text=Admin');
    await page.waitForSelector('.admin-users');

    const newEmail = `ui-added-${Date.now()}@example.com`;
    await page.fill('.admin-input', newEmail);
    await page.click('.overlay-card button:has-text("Add")');

    await expect(page.locator('.admin-users')).toContainText(newEmail);

    const row = page.locator('.admin-user', { hasText: newEmail });
    await row.locator('.admin-remove').click();
    await expect(page.locator('.admin-users')).not.toContainText(newEmail);
  });

  test('Settings opens and offers the map view and language options', async ({ page }) => {
    await signInAndWait(page);
    await openMenu(page);
    await page.click('text=Settings');

    await expect(page.locator('.overlay-head h2')).toHaveText('Settings');
    await expect(page.locator('input[name="mapViewMode"]')).toHaveCount(2);
    await expect(page.locator('.setting-select')).toBeVisible();
    // The retired manual "3D Buildings" mode must not reappear.
    await expect(page.locator('.overlay-card')).not.toContainText('3D Buildings (free)');
  });

  test('a non-admin member does not see the Admin item', async ({ page, request }) => {
    const member = `member-${Date.now()}@example.com`;
    await request.post('/api/users', {
      headers: { Authorization: `Bearer ${ADMIN_EMAIL}` },
      data: { email: member, isAdmin: false },
    });

    await signInAndWait(page, member);
    await openMenu(page);

    await expect(page.locator('.main-menu-paper')).not.toContainText('Admin');
    await expect(page.locator('.main-menu-paper')).toContainText('Settings');

    await request.delete(`/api/users/${encodeURIComponent(member)}`, {
      headers: { Authorization: `Bearer ${ADMIN_EMAIL}` },
    });
  });

  test('the map opens tilted to 45 degrees', async ({ page }) => {
    // Reported: the view drops back to flat. The app asks for a constant
    // tilt, and Maps clamps the rendered value by zoom rather than
    // flattening, so a tilt of 0 here means the app never asked.
    await signInAndWait(page);
    const tilt = await page.evaluate(() => {
      const m = window.HomePage.map.googleMap;
      return { requested: window.__mapsStub.tiltCalls, rendered: m.getTilt(), zoom: m.getZoom() };
    });
    expect(tilt.requested, 'app should request a 45 degree tilt').toContain(45);
    expect(tilt.rendered).toBe(45);
  });

  test('stays signed in across a page reload', async ({ page }) => {
    // Reported: a refresh asks you to sign in again. With the whole app
    // behind sign-in, losing the session on every refresh makes it unusable.
    await signInAndWait(page, ADMIN_EMAIL);
    await page.reload();

    await expect(page.locator('.menu')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.welcome-screen')).toHaveCount(0);
  });

  test('keeps the 45 degree tilt across a reload', async ({ page }) => {
    await signInAndWait(page);
    await page.reload();
    await page.waitForSelector('.menu', { timeout: 15000 });

    const rendered = await page.evaluate(() => window.HomePage.map.googleMap.getTilt());
    expect(rendered).toBe(45);
  });

  test('signing out returns to the welcome screen', async ({ page }) => {
    await signInAndWait(page);
    await openMenu(page);
    await page.click('text=Logout');

    await waitForWelcome(page);
    await expect(page.locator('.menu')).toHaveCount(0);
    // The stored session must be cleared, or a reload would silently sign
    // the user back in after they explicitly signed out.
    await page.reload();
    await waitForWelcome(page);
  });
});
