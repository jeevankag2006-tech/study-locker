**Live Demo:** https://study-locker-eiae.onrender.com/

# Study Locker

**Live app:** PASTE YOUR RENDER LINK HERE

A private study-goal workspace built for Workora Full Stack Development Task 6 (User Authentication & JWT). Node.js, Express, bcryptjs, jsonwebtoken, SQLite and vanilla HTML/CSS/JS.

![Study Locker interface — UI preview with mocked API](screenshot.png)

## Features

- Create an account, sign in, sign out and delete your account.
- Passwords hashed with bcrypt (cost 10), with no plaintext password field.
- HS256 JWT with a one-hour expiry in an HttpOnly, SameSite=Lax cookie (Secure in production).
- Protected routes verify the signature, expiry and existence of the user.
- Every goal operation is scoped to the signed-in account; SQLite enforces unique emails and cascading deletion.
- Five failed sign-in attempts pause sign-in for that email for 15 minutes. The demo uses an in-memory limiter.
- Cross-origin write checks, no-store API responses and security headers.
- Responsive UI, study goals, progress indicator, password visibility toggle and feedback messages.

## Run locally

Requires Node.js 22.13+ (22.16.0 recommended).

```sh
npm install
node -e 'const fs=require("node:fs"); if(!fs.existsSync(".env")) fs.writeFileSync(".env", "JWT_SECRET="+require("node:crypto").randomBytes(32).toString("hex")+"\n",{mode:0o600})'
npm start
```

Open http://localhost:3000. Keep the server running and use a **second** terminal for `npm run check` and `npm test`. Use made-up emails and unique practice passwords only. `npm run reset` deletes the local database; stop the server first. Never commit `.env`, the SQLite database, or cookies.

## API

| Method | Address | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register `{name,email,password}`, 201 or 400/409 |
| POST | `/api/auth/login` | Login `{email,password}`, 200 or 400/401/429 |
| POST | `/api/auth/logout` | Clear the cookie, 204 |
| GET | `/api/auth/me` | Session and expiry, 200 or 401 |
| DELETE | `/api/auth/me` | Delete account and owned goals, 204 or 401 |
| GET | `/api/goals` | Own goals, newest first |
| POST | `/api/goals` | Create `{text}`, max 120 characters |
| PATCH | `/api/goals/:id` | Set `{done: true}` or `{done: false}` |
| DELETE | `/api/goals/:id` | Delete own goal, 204 |
| GET | `/api/health` | Public health check |

Private endpoints require the `token` cookie. Another user's goal returns 404. Errors use `{error: "message"}`. The SQLite file is stored at `data/study-locker.sqlite` by default; `DB_PATH` can override it. `store.js` contains the schema and parameterized queries.

## Testing

- `npm test`: five SQLite unit tests covering unique emails, hash format guard, owner-scoped queries, cascade deletion, and persistence. These use a fake hash-shaped fixture, not actual bcrypt.
- `npm run check`: original Workora HTTP integration checker (17 checks). Includes weak passwords, forged/unsigned JWTs, protected routes, ownership and lockout. Run with a live server first.
- `node check-api.mjs https://YOUR-APP.onrender.com`: repeat against HTTPS deployment.
- Postman: import `postman/study-locker.postman_collection.json`, set `baseUrl` in collection variables, use the collection runner and allow cookies. It creates a test account and removes it at the end.
- Manual: register two practice accounts in separate browser profiles, add goals in one, verify the other sees none, inspect the token's HttpOnly/Secure flags, and try invalid sign-in. Check the mobile layout.

Verification status when packaged: SQLite tests and JS syntax checks passed. Browser preview uses mocked API responses. Dependency download was blocked by DNS in the build environment; the actual Express/bcrypt/JWT HTTP checker and Postman runner must still be run after npm install. No full security audit is claimed.

## Deploy on Render

Create a Node Web Service with build `npm install`, start `npm start`, health check `/api/health`. Set `NODE_VERSION=22.16.0`, `NODE_ENV=production`, and `JWT_SECRET` to a private random value (generate using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). Alternatively use the included Blueprint with an automatically generated secret. Do not put the secret in GitHub. Free Render storage is ephemeral; accounts and goals can disappear on restart or redeploy. Use a persistent disk/database for real data.

## Security scope

This is an educational single-instance demo. Logout clears the browser cookie; an already stolen token would remain usable until expiry or account deletion. No password reset, email verification, persistent distributed rate limiter or token revocation is included. Do not use real or reused credentials. Production requires further security review and persistent hosting.

## Learning reflection

Add your own short reflection after reviewing the implementation and running the tests. The main concepts are password hashing versus encryption, JWT signature verification, HttpOnly cookies, and server-side ownership checks.

Starter kit and original checker/Postman collection: Workora internship practice materials.
