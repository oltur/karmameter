// Shared helpers: page setup and the sign-in seam.
const fs = require('fs');
const path = require('path');

const MAPS_STUB = fs.readFileSync(path.join(__dirname, 'maps-stub.js'), 'utf8');

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3102';
const ADMIN_EMAIL = 'olturua@gmail.com';
const SECOND_ADMIN_EMAIL = 'banderhelen@gmail.com';

/**
 * Prepares a page so no request ever leaves the machine.
 *
 * - Google Identity's script is aborted; tests sign in through
 *   handleOauthToken directly rather than driving Google's popup, which no
 *   end-to-end test can do.
 * - The browser's own call to Google's userinfo endpoint is fulfilled
 *   locally, echoing the token as the email - matching the identity stub the
 *   API talks to, so both sides agree on who is signed in.
 * - google.maps is stubbed before app code runs (see maps-stub.js).
 *
 * @param {object} [options]
 * @param {boolean} [options.stubMaps=true] set false to assert that the app
 *   does NOT load Maps (the signed-out cost-regression check).
 */
async function preparePage(page, options = {}) {
  const { stubMaps = true } = options;

  const googleHits = [];
  page.__googleHits = googleHits;

  // Anything heading for Google is recorded, then handled locally. A test can
  // inspect page.__googleHits to prove no billable call was attempted.
  await page.route(/(googleapis\.com|google\.com|gstatic\.com)/, async (route) => {
    const url = route.request().url();
    googleHits.push(url);

    if (url.includes('openidconnect.googleapis.com/v1/userinfo')) {
      const auth = route.request().headers().authorization || '';
      const token = auth.replace(/^Bearer\s+/i, '').trim();
      if (!token.includes('@')) {
        await route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"invalid_token"}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sub: `stub-${token}`,
          email: token,
          name: token.split('@')[0],
          given_name: token.split('@')[0],
          picture: '',
        }),
      });
      return;
    }

    // Identity script, Maps script, fonts: never actually fetched.
    await route.abort();
  });

  if (stubMaps) {
    await page.addInitScript(MAPS_STUB);
  }
}

/** True once the app has rendered the signed-out welcome screen. */
async function waitForWelcome(page) {
  await page.waitForSelector('.welcome-screen', { timeout: 15000 });
}

/**
 * Signs in as `email` through the app's own token handler - the same function
 * Google's popup callback invokes - so everything after the popup is the real
 * code path: userinfo lookup, /me, the server-side allow-list, then render.
 */
async function signIn(page, email = ADMIN_EMAIL) {
  await page.evaluate((token) => window.HomePage.handleOauthToken({ access_token: token }), email);
}

/** Signs in and waits for the map UI to replace the welcome screen. */
async function signInAndWait(page, email = ADMIN_EMAIL) {
  await signIn(page, email);
  await page.waitForSelector('.menu', { timeout: 15000 });
}

async function openMenu(page) {
  await page.click('.hamburger-link');
  await page.waitForSelector('.main-menu-paper', { timeout: 5000 });
}

module.exports = {
  BASE_URL,
  ADMIN_EMAIL,
  SECOND_ADMIN_EMAIL,
  preparePage,
  waitForWelcome,
  signIn,
  signInAndWait,
  openMenu,
};
