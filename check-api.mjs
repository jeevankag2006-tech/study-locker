// check-api.mjs: tests your API from the outside, the way a browser or a reviewer would.
//
//   node check-api.mjs                                   checks http://localhost:3000
//   node check-api.mjs https://your-app.onrender.com      checks your live app
//
// It needs Node.js 20 or newer and no packages. Each line says PASS or FAIL, and a FAIL says what
// came back instead. It sends real requests, so it adds test data (and removes it where your API
// lets it). You do not need to change this file.

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`  PASS  ${name}`);
  } catch (err) {
    results.push(false);
    console.log(`  FAIL  ${name}`);
    console.log(`        ${err.message}`);
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

function needs(value, what) {
  if (value === undefined || value === null) throw new Error(`skipped: ${what} did not work, so this cannot be tested yet`);
  return value;
}

// Send one request. body: an object (sent as JSON), a string (sent as it is) or undefined.
async function call(method, path, body, headers = {}) {
  const options = { method, headers: { ...headers }, redirect: 'manual', signal: AbortSignal.timeout(20000) };
  if (body !== undefined) {
    options.headers['Content-Type'] = options.headers['Content-Type'] || 'application/json';
    options.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, options);
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, json, text, headers: res.headers };
}

function said(r) {
  const body = r.text.length > 160 ? `${r.text.slice(0, 160)}...` : r.text;
  return `answered ${r.status}${body ? `: ${body}` : ''}`;
}

async function reachable() {
  try {
    await fetch(`${BASE}/`, { signal: AbortSignal.timeout(90000) });
    return true;
  } catch {
    console.log(`Could not reach ${BASE}`);
    console.log('Start your server first (npm run dev in the starter folder), then run this again.');
    console.log('For a live app, check the address. A sleeping free server can take a minute to wake up.');
    return false;
  }
}

// ---------------------------------------------------------------- the checks for this task
const tag = `k${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = `check-${tag}-2468`;
const people = {};       // the test accounts this script makes: { email, id, token, answer }

// The token cookie in an answer's Set-Cookie headers: { line, value }, or undefined.
function tokenCookie(r) {
  const lines = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || ''];
  const line = lines.find((l) => /^token=/i.test(l));
  return line ? { line, value: line.slice('token='.length).split(';')[0] } : undefined;
}

const signedIn = (token) => ({ Cookie: `token=${token}` });

// The header and payload of a JWT are JSON written in base64url: anyone can read them.
function readPart(part) {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}
const toPart = (object) => Buffer.from(JSON.stringify(object)).toString('base64url');
const leaksSecret = (text) => /password|\$2[aby]\$/i.test(text);

async function signUp(who) {
  const email = `${who}.${tag}@example.com`;
  const r = await call('POST', '/api/auth/register', { name: `Check ${who}`, email, password: PASSWORD });
  if (r.status === 201) people[who] = { email, id: r.json?.user?.id, token: tokenCookie(r)?.value, answer: r };
  return r;
}

async function run() {
  await check('The home page loads', async () => {
    const r = await call('GET', '/');
    expect(r.status === 200, `GET / ${said(r)}`);
    expect(/<html/i.test(r.text), 'GET / did not send an HTML page');
  });

  await check('POST /api/auth/register creates an account (201) and never sends the password back', async () => {
    const r = await signUp('asha');
    expect(r.status === 201, `POST /api/auth/register ${said(r)}`);
    const user = r.json?.user;
    expect(user && typeof user.id === 'string' && user.email === people.asha.email && user.name === 'Check asha',
      `expected { user: { id, name, email } }, but it ${said(r)}`);
    expect(!leaksSecret(r.text), 'the answer mentions a password or a bcrypt hash: send publicUser(user) only');
  });

  await check('Signing up sets an HTTP-only, SameSite cookie named token', async () => {
    const asha = needs(people.asha, 'signing up');
    const c = tokenCookie(asha.answer);
    expect(c && c.value, 'the answer has no "Set-Cookie: token=..." header: call signIn(res, user) (TODO 2)');
    expect(/;\s*httponly/i.test(c.line), `the cookie needs HttpOnly: ${c.line.slice(0, 160)}`);
    expect(/;\s*samesite=(lax|strict)/i.test(c.line), `the cookie needs SameSite=Lax: ${c.line.slice(0, 160)}`);
    expect(/;\s*(max-age|expires)=/i.test(c.line), 'the cookie needs maxAge, so it ends when the token does');
    if (BASE.startsWith('https://')) {
      expect(/;\s*secure/i.test(c.line), "online, the cookie needs Secure: set NODE_ENV to production in your host's settings");
    }
  });

  await check('The token is a signed JWT (HS256) with sub and an expiry, and no password in it', async () => {
    const token = needs(people.asha?.token, 'the token cookie');
    const parts = token.split('.');
    expect(parts.length === 3, 'a JWT has three parts separated by dots');
    const header = readPart(parts[0]);
    const payload = readPart(parts[1]);
    expect(header?.alg === 'HS256', `expected "alg": "HS256" in the header, got ${JSON.stringify(header)}`);
    expect(payload?.sub === people.asha.id, `the payload needs sub: the user's id; got ${JSON.stringify(payload)}`);
    expect(typeof payload.exp === 'number' && typeof payload.iat === 'number' && payload.exp - payload.iat <= 86400,
      'the token needs an expiry of one day or less: expiresIn in jwt.sign() (this kit uses 1h)');
    const text = JSON.stringify(payload);
    expect(!text.includes(PASSWORD) && !/\$2[aby]\$/.test(text), 'the payload holds the password or its hash, and anyone can read it');
  });

  await check('Sign-up refuses a weak password, a wrong email or an empty name (400)', async () => {
    const email = `weak.${tag}@example.com`;
    const tries = [
      [{ name: 'Check weak', email, password: 'abc123' }, 'a 6-character password'],
      [{ name: 'Check weak', email, password: 'onlyletters' }, 'a password with no number'],
      [{ name: 'Check weak', email, password: '1234567890' }, 'a password with no letter'],
      [{ name: 'Check weak', email: 'not-an-email', password: PASSWORD }, 'an email with no @'],
      [{ name: '   ', email, password: PASSWORD }, 'a name of only spaces'],
    ];
    for (const [body, what] of tries) {
      const r = await call('POST', '/api/auth/register', body);
      expect(r.status === 400 && typeof r.json?.error === 'string', `${what} ${said(r)} (expected 400 and { error })`);
    }
  });

  await check('The same email again answers 409, even in capitals', async () => {
    const asha = needs(people.asha, 'signing up');
    const r = await call('POST', '/api/auth/register', { name: 'Check again', email: asha.email.toUpperCase(), password: PASSWORD });
    expect(r.status === 409, `the same email in capitals ${said(r)} (expected 409): keep and compare emails in lowercase`);
  });

  await check('GET /api/auth/me with the cookie answers who is signed in', async () => {
    const token = needs(people.asha?.token, 'the token cookie');
    const r = await call('GET', '/api/auth/me', undefined, signedIn(token));
    expect(r.status === 200 && r.json?.user?.id === people.asha.id, `GET /api/auth/me ${said(r)}`);
    expect(!leaksSecret(r.text), 'the answer mentions a password or a bcrypt hash');
  });

  await check('Without a token, protected routes answer 401', async () => {
    for (const [method, path, body] of [['GET', '/api/auth/me'], ['GET', '/api/goals'], ['POST', '/api/goals', { text: 'Sneaky goal' }]]) {
      const r = await call(method, path, body);
      expect(r.status === 401 && typeof r.json?.error === 'string', `${method} ${path} with no cookie ${said(r)} (expected 401 and { error })`);
    }
  });

  await check('A changed, unsigned or made-up token answers 401', async () => {
    const token = needs(people.asha?.token, 'the token cookie');
    const [header, payload, signature] = token.split('.');
    const longer = { ...readPart(payload), exp: Math.floor(Date.now() / 1000) + 365 * 86400 };
    const fakes = [
      [`${header}.${toPart(longer)}.${signature}`, 'a token whose payload was changed (a year-long expiry)'],
      [`${toPart({ alg: 'none', typ: 'JWT' })}.${payload}.`, 'a token with "alg": "none" and no signature'],
      ['not.a.token', 'a made-up token'],
    ];
    for (const [fake, what] of fakes) {
      const r = await call('GET', '/api/auth/me', undefined, signedIn(fake));
      expect(r.status === 401, `${what} ${said(r)} (expected 401): check it with jwt.verify() and algorithms: ['HS256']`);
    }
  });

  await check('POST /api/auth/login signs in with the right password, whatever the email\'s capitals', async () => {
    const asha = needs(people.asha, 'signing up');
    const r = await call('POST', '/api/auth/login', { email: asha.email.toUpperCase(), password: PASSWORD });
    expect(r.status === 200 && r.json?.user?.id === asha.id, `signing in ${said(r)}`);
    const c = tokenCookie(r);
    expect(c && c.value, 'signing in gave no "Set-Cookie: token=..." header: call signIn(res, user)');
    expect(!leaksSecret(r.text), 'the answer mentions a password or a bcrypt hash');
    asha.token = c.value;
  });

  await check('A wrong password and an unknown email get the same 401 answer', async () => {
    const asha = needs(people.asha, 'signing up');
    const wrong = await call('POST', '/api/auth/login', { email: asha.email, password: `${PASSWORD}x` });
    const unknown = await call('POST', '/api/auth/login', { email: `nobody.${tag}@example.com`, password: PASSWORD });
    expect(wrong.status === 401, `a wrong password ${said(wrong)} (expected 401)`);
    expect(unknown.status === 401, `an unknown email ${said(unknown)} (expected 401)`);
    expect(wrong.json?.error === unknown.json?.error,
      'the two answers differ, which tells strangers which emails have accounts: use one message for both');
  });

  await check('You can add, list, tick and remove your own goals', async () => {
    const auth = signedIn(needs(people.asha?.token, 'signing in'));
    const keep = await call('POST', '/api/goals', { text: `Revise SQL joins ${tag}` }, auth);
    expect(keep.status === 201 && typeof keep.json?.id === 'string' && keep.json.done === false, `POST /api/goals ${said(keep)}`);
    const drop = await call('POST', '/api/goals', { text: `Read chapter 4 ${tag}` }, auth);
    expect(drop.status === 201, `a second POST /api/goals ${said(drop)}`);
    const list = await call('GET', '/api/goals', undefined, auth);
    expect(list.status === 200 && Array.isArray(list.json) && list.json.some((g) => g.id === keep.json.id), `GET /api/goals ${said(list)}`);
    const tick = await call('PATCH', `/api/goals/${keep.json.id}`, { done: true }, auth);
    expect(tick.status === 200 && tick.json?.done === true, `PATCH /api/goals/:id with { done: true } ${said(tick)}`);
    const del = await call('DELETE', `/api/goals/${drop.json.id}`, undefined, auth);
    expect(del.status === 204, `DELETE /api/goals/:id ${said(del)} (expected 204)`);
    const again = await call('DELETE', `/api/goals/${drop.json.id}`, undefined, auth);
    expect(again.status === 404, `removing it a second time ${said(again)} (expected 404)`);
    people.asha.goal = keep.json.id;
  });

  await check('Someone else cannot see, tick or remove your goals (404)', async () => {
    const goal = needs(people.asha?.goal, 'adding a goal');
    const r = await signUp('kabir');
    expect(r.status === 201, `signing up a second person ${said(r)}`);
    const kabir = signedIn(needs(people.kabir?.token, "the second person's cookie"));
    const list = await call('GET', '/api/goals', undefined, kabir);
    expect(list.status === 200 && Array.isArray(list.json), `GET /api/goals as the second person ${said(list)}`);
    expect(!list.json.some((g) => g.id === goal),
      "the second person's list shows the first person's goal: keep only req.user.id's goals (TODO 5)");
    const tick = await call('PATCH', `/api/goals/${goal}`, { done: false }, kabir);
    expect(tick.status === 404, `ticking someone else's goal ${said(tick)} (expected 404)`);
    const del = await call('DELETE', `/api/goals/${goal}`, undefined, kabir);
    expect(del.status === 404, `removing someone else's goal ${said(del)} (expected 404)`);
    const mine = await call('GET', '/api/goals', undefined, signedIn(people.asha.token));
    expect(Array.isArray(mine.json) && mine.json.some((g) => g.id === goal && g.done === true),
      "the first person's goal was changed or removed by the second person");
  });

  await check('POST /api/auth/logout clears the cookie (204)', async () => {
    const r = await call('POST', '/api/auth/logout');
    expect(r.status === 204, `POST /api/auth/logout ${said(r)}`);
    const c = tokenCookie(r);
    expect(c && (c.value === '' || /expires=thu, 01 jan 1970/i.test(c.line)),
      "the answer does not clear the token cookie: res.clearCookie('token', COOKIE)");
  });

  await check('After 5 wrong passwords, sign-in for that email pauses (429)', async () => {
    const r = await signUp('ravi');
    expect(r.status === 201, `signing up a third person ${said(r)}`);
    const { email } = people.ravi;
    for (let i = 1; i <= 5; i += 1) {
      const wrong = await call('POST', '/api/auth/login', { email, password: `wrong-${i}-${PASSWORD}` });
      expect(wrong.status === 401, `wrong password number ${i} ${said(wrong)} (expected 401)`);
    }
    const sixth = await call('POST', '/api/auth/login', { email, password: PASSWORD });
    expect(sixth.status === 429, `the sixth try, even with the right password, ${said(sixth)} (expected 429)`);
    expect(sixth.headers.get('retry-after'), 'a 429 answer should say when to try again, in a Retry-After header');
  });

  await check('DELETE /api/auth/me deletes the account, and its token stops working', async () => {
    const asha = needs(people.asha?.token ? people.asha : undefined, 'signing in');
    const r = await call('DELETE', '/api/auth/me', undefined, signedIn(asha.token));
    expect(r.status === 204, `DELETE /api/auth/me ${said(r)} (expected 204)`);
    asha.deleted = true;
    const me = await call('GET', '/api/auth/me', undefined, signedIn(asha.token));
    expect(me.status === 401, `the deleted account's token still works: GET /api/auth/me ${said(me)} (requireAuth must check that the user still exists)`);
    const login = await call('POST', '/api/auth/login', { email: asha.email, password: PASSWORD });
    expect(login.status === 401, `signing in to the deleted account ${said(login)} (expected 401)`);
  });

  await check('An unknown API address answers 404 with a JSON error', async () => {
    const r = await call('GET', `/api/nothing-here-${tag}`);
    expect(r.status === 404 && typeof r.json?.error === 'string', `GET /api/nothing-here ${said(r)}`);
  });

  // Tidy up: delete the other test accounts, where the API allows it.
  for (const who of ['asha', 'kabir', 'ravi']) {
    const person = people[who];
    if (person?.token && !person.deleted) {
      await call('DELETE', '/api/auth/me', undefined, signedIn(person.token)).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------- run them
if (await reachable()) {
  console.log(`Checking ${BASE}\n`);
  await run();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} of ${results.length} checks passed.`);
  if (passed === results.length) {
    console.log('Your API does everything the checker tests. Now work through the test plan in the guide.');
  }
  process.exitCode = passed === results.length ? 0 : 1;
} else {
  process.exitCode = 2;
}
