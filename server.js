// Study Locker: create an account, sign in, and keep a list of study goals that only you can see.
// Start it with "npm run dev", then open http://localhost:3000

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { openStore } = require('./store');

// Read settings from the .env file next to this one, if there is one (done). Online, the host's
// settings are used instead, and there is no .env file.
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch {
  // no .env file: that is fine
}

const app = express();
const PORT = process.env.PORT || 3000;
const ONLINE = process.env.NODE_ENV === 'production';

// The secret that signs every token (done). Anyone who knows it can make a token for any account, so
// it lives in .env on your computer and in the host's settings online: never in the code, never on GitHub.
let JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 32) {
  if (ONLINE) {
    console.error('JWT_SECRET is missing or shorter than 32 characters. Add it to your host\'s environment settings.');
    process.exit(1);
  }
  JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('No JWT_SECRET in .env yet, so this run uses a random one and every restart signs everyone out.');
  console.warn('Step 2 of the guide shows how to make one.');
}

const TOKEN_HOURS = 1;                 // how long one sign-in lasts
const BCRYPT_COST = 10;                // each step up doubles the time it takes to hash or check a password
const COOKIE = {
  httpOnly: true,                      // page scripts cannot read it
  sameSite: 'lax',                     // not sent with other sites' forms and fetches
  secure: ONLINE,                      // online, only ever sent over https
  path: '/',
};

const store = openStore(process.env.DB_PATH || path.join(__dirname, 'data', 'study-locker.sqlite'));

app.disable('x-powered-by');           // do not tell visitors which framework runs the site
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  next();
});
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // Reject cross-origin browser writes; CLI clients without an Origin header are supported.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('Origin');
    if (req.get('Sec-Fetch-Site') === 'cross-site' || (origin && origin !== `${ONLINE ? 'https' : 'http'}://${req.get('Host')}`)) {
      return res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    }
  }
  next();
});
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());               // turns the Cookie header into req.cookies
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------------ helpers (done)
function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

// Emails are kept in lowercase, so Ananya.Rao@Example.com and ananya.rao@example.com are one account.
function cleanEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// What is wrong with a new password, or '' if nothing is. Change the rules here and only here.
function passwordProblem(password) {
  if (password.length < 8) return 'A password needs at least 8 characters.';
  // bcrypt only uses the first 72 bytes of a password, so refuse longer ones instead of cutting them.
  if (Buffer.byteLength(password, 'utf8') > 72) return 'That password is too long. Please use a shorter one.';
  if (!/\p{L}/u.test(password) || !/\p{N}/u.test(password)) {
    return 'A password needs at least one letter and one number.';
  }
  return '';
}

// What the API shows of a person: never the password hash.
function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function publicGoal(goal) {
  return { id: goal.id, text: goal.text, done: Boolean(goal.done), createdAt: goal.createdAt };
}


// The hash of a password nobody has (done). Sign-in checks against it when the email is unknown, so a
// wrong email takes as long as a wrong password, and the timing does not reveal who has an account.
const NO_SUCH_USER = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_COST);

// Per-email limit: count failed attempts plus requests currently checking a password.
// In-memory, single-instance demo; production should use a shared rate limiter and IP limits.
const MAX_WRONG = 5;
const LOCK_MS = 15 * 60 * 1000;
const wrongTries = new Map();
function loginLimit(req, res, next) {
  const email = cleanEmail(req.body?.email);
  if (!email || email.length > 254) return next();
  const now = Date.now();
  let entry = wrongTries.get(email);
  if (!entry || (now - entry.since >= LOCK_MS && !entry.pending)) {
    entry = { count: 0, pending: 0, since: now };
    wrongTries.set(email, entry);
  }
  if (entry.count + entry.pending >= MAX_WRONG) {
    const seconds = Math.max(1, Math.ceil((entry.since + LOCK_MS - now) / 1000));
    res.set('Retry-After', String(seconds));
    return res.status(429).json({ error: 'Too many sign-in attempts. Please try again later.' });
  }
  entry.pending++;
  let released = false;
  function release(finished) {
    if (released) return;
    released = true;
    entry.pending--;
    if (finished && res.statusCode === 200) entry.count = 0;
    else if (!finished || res.statusCode === 401) entry.count++;
    if (!entry.count && !entry.pending && wrongTries.get(email) === entry) wrongTries.delete(email);
  }
  res.once('finish', () => release(true));
  res.once('close', () => release(res.writableFinished));
  next();
}
setInterval(() => {
  for (const [email, entry] of wrongTries) {
    if (!entry.pending && Date.now() - entry.since >= LOCK_MS) wrongTries.delete(email);
  }
}, LOCK_MS).unref();

// ------------------------------------------------------------------ signing up and signing in
// Give the browser a signed token in a cookie; no token or hash in the JSON response.
function signIn(res, user) {
  const token = jwt.sign({ sub: user.id }, JWT_SECRET, { algorithm: 'HS256', expiresIn: `${TOKEN_HOURS}h` });
  res.cookie('token', token, { ...COOKIE, maxAge: TOKEN_HOURS * 60 * 60 * 1000 });
}

app.post('/api/auth/register', async (req, res) => {
  const name = cleanText(req.body?.name);
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;
  if (!name || name.length > 60) return res.status(400).json({ error: 'Enter a name up to 60 characters.' });
  if (!EMAIL.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (typeof password !== 'string') return res.status(400).json({ error: 'Enter a password.' });
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const user = { id: crypto.randomUUID(), name, email, passwordHash, createdAt: new Date().toISOString() };
  // The UNIQUE constraint also protects against simultaneous sign-ups.
  if (!store.addUser(user)) return res.status(409).json({ error: 'An account with that email already exists.' });
  signIn(res, user);
  res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', loginLimit, async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;
  if (!email || email.length > 254 || typeof password !== 'string' || !password) return res.status(400).json({ error: 'Enter your email and password.' });
  const user = store.userByEmail(email);
  // Even an unknown email performs bcrypt work. Reject overlong passwords to avoid bcrypt truncation.
  const validLength = Buffer.byteLength(password, 'utf8') <= 72;
  const ok = await bcrypt.compare(validLength ? password : 'invalid-overlong-password', user?.passwordHash || NO_SUCH_USER);
  if (!user || !ok || !validLength) return res.status(401).json({ error: 'Wrong email or password.' });
  signIn(res, user);
  res.json({ user: publicUser(user) });
});

// POST /api/auth/logout: sign out (done). Clearing a cookie needs the options it was set with.
app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token', COOKIE);
  res.status(204).end();
});

// ------------------------------------------------------------------ protecting routes
// requireAuth runs before every route that needs a signed-in person. It either answers 401, or sets
// req.user and calls next(), which runs the route itself.
function requireAuth(req, res, next) {
  const token = req.cookies.token;
  if (typeof token !== 'string' || !token) return res.status(401).json({ error: 'Please sign in.' });
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    return res.status(401).json({ error: err.name === 'TokenExpiredError' ? 'Your session has ended. Please sign in again.' : 'Invalid session. Please sign in again.' });
  }
  if (!payload || typeof payload.sub !== 'string' || !Number.isFinite(payload.exp)) return res.status(401).json({ error: 'Invalid session. Please sign in again.' });
  const user = store.userById(payload.sub);
  if (!user) return res.status(401).json({ error: 'Please sign in.' });
  req.user = publicUser(user);
  req.tokenExpiresAt = payload.exp * 1000;
  next();
}

// GET /api/auth/me: who is signed in, and when the sign-in ends (done).
app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user, expiresAt: req.tokenExpiresAt ? new Date(req.tokenExpiresAt).toISOString() : null });
});

// DELETE /api/auth/me: delete the account and every goal in it, then sign out (done).
app.delete('/api/auth/me', requireAuth, (req, res) => {
  store.deleteUser(req.user.id); // SQLite cascades the deletion to all owned goals.
  res.clearCookie('token', COOKIE);
  res.status(204).end();
});

// Every goal query includes the authenticated owner's ID. Other users' IDs return 404.
app.get('/api/goals', requireAuth, (req, res) => {
  res.json(store.listGoals(req.user.id).map(publicGoal));
});
app.post('/api/goals', requireAuth, (req, res) => {
  const text = cleanText(req.body?.text);
  if (!text || text.length > 120) return res.status(400).json({ error: 'A goal needs some text, up to 120 characters.' });
  const goal = { id: crypto.randomUUID(), userId: req.user.id, text, done: false, createdAt: new Date().toISOString() };
  store.addGoal(goal);
  res.status(201).json(publicGoal(goal));
});
app.patch('/api/goals/:id', requireAuth, (req, res) => {
  if (typeof req.body?.done !== 'boolean') return res.status(400).json({ error: 'Send done as true or false.' });
  const goal = store.updateGoal(req.params.id, req.user.id, req.body.done);
  if (!goal) return res.status(404).json({ error: 'There is no goal with that id in your list.' });
  res.json(publicGoal(goal));
});
app.delete('/api/goals/:id', requireAuth, (req, res) => {
  if (!store.deleteGoal(req.params.id, req.user.id)) return res.status(404).json({ error: 'There is no goal with that id in your list.' });
  res.status(204).end();
});
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'There is no API route at this address.' });
});

app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : status === 400 ? 'Invalid request body.' : status === 413 ? 'Request body is too large.' : 'Request failed.' });
});

app.listen(PORT, () => {
  console.log(`Study Locker is running at http://localhost:${PORT}`);
});
