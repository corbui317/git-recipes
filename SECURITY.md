# Security

## Supported versions

Only the latest `v3.x` release gets fixes.

## Reporting a problem

Please report privately through GitHub: Security tab, "Report a vulnerability" on `corbui317/git-recipes`. Don't open a public issue. Expect an answer within a week; this is a small self-hosted project.

## Scope

In scope: the `api`, `web` and `mcp` code and images in this repo, and the compose and `deploy/` files. Out of scope: your reverse proxy, your sign-in provider, your host and your network.

## Security model

What Git Recipes does:

- **Sessions.** A signed cookie (`<uid>:<expiry>:<version>.<hmac>`, HMAC-SHA256 under a 32-byte key in `data/secret`), `HttpOnly`, `SameSite=Lax`, `__Host-` prefixed on https. "Sign out everywhere", a new password, a reset or removal bumps a per-Cook version, so older cookies stop working.
- **Passwords.** scrypt (N=2^15) with stored parameters, a dummy hash for unknown names, a bounded hash queue, a length rule (10 to 256) and a common-password list. Old hashes are rehashed on the next sign-in.
- **Throttling.** An in-memory sign-in throttle per account and per client address. Bad API tokens don't count against it.
- **Passkeys and device codes.** WebAuthn through `@simplewebauthn/server`, with a stored counter. Adding or removing a passkey, or making a device code, needs fresh proof. A device code lasts 10 minutes, works once, registers one passkey and never opens a session. A Cook's last way in can't be removed.
- **CSRF.** Every cookie-session write needs `Sec-Fetch-Site` of `same-origin` or `none`, or an `Origin` matching `PUBLIC_URL` (the `Host` header when `PUBLIC_URL` is unset). Writes to `/api/token/*` skip that check because they take only a bearer token: a request that also carries a session cookie is refused with 401. JSON routes require `application/json`.
- **API tokens.** `grt_` plus 256 random bits, shown once and stored as SHA-256. Scoped per area (Recipes, Cook log, Shopping list, Favourites) to See or Change. They work only on `/api/token/*`, never as a session, never for admin actions or deleting recipes, and stop on revoke, expiry, sign out everywhere, a new password or removal.
- **Share links.** An Owner or Admin can turn on a link that shows one Recipe, view-only, without sign-in. Its address holds 192 random bits. The page has the recipe's latest Main line Version, its cover photo and its source address, and no Cook's name, history or Cook log. Turning the link off kills that address for good. Turning links on and off is in the activity log. API tokens can't make or read them.
- **MCP.** Holds no state and no secrets. It checks the token with the api on every call and refuses foreign browser origins.
- **Headers.** nginx sets a strict CSP (no inline scripts), `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy`.
- **Activity log.** Sign-ins, token and passkey changes and admin actions are logged for 90 days (`AUDIT_DAYS`). Emails are masked and tokens are never logged.
- **Limits.** Length caps on names, titles, tags, notes, steps, ingredients and shopping items, and a cap on pending OIDC flows.
- **Supply chain.** Every GitHub Action is pinned to a commit SHA, workflows run with `contents: read` unless a job needs more, a weekly `npm audit` fails on high-severity runtime issues, and Dependabot proposes monthly grouped updates. The web and mcp images run as a non-root user; the api starts as root only to fix ownership of `data/`, then drops to `node`.

What Git Recipes does **not** protect:

- **The data folder.** Whoever can read `data/` (the server owner, anyone with root or Docker access) can read every recipe, the session key and the database.
- **No encryption at rest.** The SQLite file, cover photos and the session key are plain files.
- **Admin powers.** An Admin can see and change every Recipe, manage Cooks and invites, and clear the activity log (which is itself logged).
- **Plain http on the LAN.** The default install serves http on a LAN address. Anyone on that network can read or alter traffic and steal a session. Passkeys need https. Put it behind a TLS proxy before exposing it beyond a network you trust.
- **No per-device session revocation.** Signing out everywhere is all-or-nothing.
- **No HSTS.** Left to your reverse proxy.
