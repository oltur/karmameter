// Stands in for Google's OIDC userinfo endpoint.
//
// This is the one boundary an end-to-end test genuinely cannot cross: signing
// in for real would mean driving Google's consent popup with live credentials.
// So the token IS the email address - a request bearing "olturua@gmail.com"
// is answered as that user. Everything downstream of this (the API's own
// allow-list lookup, the admin checks, the UI) is the real code path.
//
// The API points at this via USERINFO_URL, which exists precisely so these
// rules can be exercised without Google; it defaults to Google in production.
const http = require('http');

const PORT = Number(process.env.IDENTITY_STUB_PORT || 27098);

http.createServer((req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

  // Mirrors Google: an absent or unparseable token is a 401, never a user.
  if (!token || token === 'invalid' || !token.includes('@')) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'invalid_token' }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    sub: `stub-${token}`,
    email: token,
    email_verified: true,
    name: token.split('@')[0],
    given_name: token.split('@')[0],
    picture: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  }));
}).listen(PORT, () => {
  process.stdout.write(`identity stub listening on ${PORT}\n`);
});
