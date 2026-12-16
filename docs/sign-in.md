# Sign-in: HTTPS, passwords, passkeys and OIDC

Out of the box everyone signs in with a name and password (the first person to sign up is the Admin, everyone else needs an invite). You can also let people sign in with the sign-in provider you already run: Authentik, Authelia or Pocket ID. Everything here is optional.

## HTTPS with Tailscale Serve

OIDC providers want an https address for the app, and the session cookie should only travel over https. On the server:

```sh
tailscale serve --bg 3000      # use the port the app listens on (3001 in deploy/docker-compose.yml)
tailscale serve status         # shows https://<host>.<tailnet>.ts.net
```

Set `PUBLIC_URL` to that address, for example `https://worth-server.tail1234.ts.net`. When `PUBLIC_URL` starts with `https://`, the session cookie is marked `Secure`.

## Environment variables

| Variable | Meaning |
| --- | --- |
| `PUBLIC_URL` | The address people use, no trailing slash. Needed for OIDC. |
| `RP_ID`, `ORIGIN` | Passkeys only. Default to the host name and origin of `PUBLIC_URL`; set them only to override. Passkeys need an https `PUBLIC_URL`. |
| `OIDC_ISSUER` | The provider's issuer URL (the page `/.well-known/openid-configuration` lives under it). |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | From the provider. The secret lives only here, never in the database or the UI. |
| `OIDC_LABEL` | Text for the button: "Sign in with *label*". Default `your provider`. |
| `OIDC_ADMIN_GROUP` | Members become Admins. |
| `OIDC_USER_GROUP` | Members become Cooks. Someone in neither group is refused. At least one of the two must be set. |
| `OIDC_GROUPS_CLAIM` | Where the groups are in the token. Default `groups`. |
| `OIDC_MATCH_CLAIM` | `sub` (default) or `email`. With `email`, a sign-in is accepted only when the provider says the email is verified, and the verified email is what identifies the Cook. A Cook's own saved email is never used to link accounts, because Cooks type it in unverified. |

OIDC turns on only when `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `PUBLIC_URL` are all set and at least one group is named. If you set some of the issuer, client ID and secret but not the rest, the app stops at start with a message saying what is missing (so a typo can't silently leave password-only sign-in); other `OIDC_*` variables alone are ignored. On the Ubuntu server, pass them to the installer (`sudo -E ./install.sh`) or put them in `/opt/git-recipes/.env`, then `docker compose up -d`.

## Passkeys

With an https `PUBLIC_URL`, the sign-in page offers **Sign in with a passkey** and invite sign-up can use a passkey instead of a password. Cooks manage passkeys on Settings; the server steps are in `deploy/README.md`. A Cook can't remove their last way in (a passkey, a usable password, or a linked provider account).

## How it behaves

- Roles come from the groups on every sign-in. An OIDC Cook's role shows read-only on Settings. The provider cannot demote the last active Admin.
- The first sign-in creates a Cook named from `preferred_username`, then `name`, then `sub` (a number is added if the name is taken). No invite needed.
- An existing password Cook presses **Link sign-in** on Settings to attach their provider account and keep their Recipes. That is the only way an existing Cook joins the provider; a provider sign-in that matches nobody gets a new Cook.
- Removed Cooks are refused even if the provider lets them in, until an Admin restores them.
- The app stores issuer, subject, email, name, groups and last sign-in per Cook, and no provider tokens. Log out only signs you out of Git Recipes.
- An Admin can hide the password form on Settings → Server. A small "Sign in with password" link stays, and Admin passwords keep working, in case the provider is down.

## Setting up a provider

In every case the **redirect URI** is `<PUBLIC_URL>/api/auth/oidc/callback`, the **scopes** are `openid profile email groups`, and the client authenticates with its secret (client secret basic, the default).

### Authentik
1. Applications → Create with Provider → OAuth2/OpenID. Client type *Confidential*; copy the client ID and secret.
2. Add the redirect URI above (strict). Under Scopes keep `openid`, `email`, `profile`.
3. The built-in `profile` scope already includes `groups`. Create groups (for example `recipes-admins`, `recipes-users`), add people, and bind the groups to the application so only they can open it.
4. `OIDC_ISSUER` is `https://<authentik>/application/o/<application-slug>/`.

### Authelia
1. In `identity_providers.oidc.clients` add a client with the id, a hashed secret, `redirect_uris` as above, `scopes: [openid, profile, email, groups]` and `token_endpoint_auth_method: client_secret_basic`.
2. Groups come from your Authelia users file or LDAP backend; Authelia sends them in the `groups` claim.
3. `OIDC_ISSUER` is your Authelia address, for example `https://auth.example.com`.

### Pocket ID
1. Settings → OIDC Clients → Add. Paste the redirect URI; copy the client ID and secret.
2. Create user groups (Pocket ID calls them User Groups) and, on the client, restrict it to those groups. Make sure the groups claim is included for the client.
3. `OIDC_ISSUER` is your Pocket ID address, for example `https://id.example.com`.

If you use plain http on a LAN for the provider, the app accepts an `http://` issuer; use https wherever you can.
