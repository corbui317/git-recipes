# Changelog

Versions follow [SemVer](https://semver.org). Releases are tagged `vMAJOR.MINOR.PATCH`.

## 3.0.0

Rebuilt on openGym's stack, defences and standards. Data migrates forward; everyone signs in again once.

- **Security:** signed session cookies with sign-out-everywhere, origin-checked writes, scrypt with a hash queue, sign-in throttle, activity log, security headers, length limits, all-or-nothing saves for fork, merge, pull and shopping list.
- **Passkeys** and one-time **device codes**.
- **API tokens** (`grt_`), scoped, with a documented `api/openapi.yaml`.
- **React + Vite front end** served by nginx; separate `api` and `web` containers.
- **MCP server** (stdio and HTTP) so Claude can work with recipes ([docs/MCP.md](docs/MCP.md)).
- **CI:** strict `tsc` for api, web and mcp, actions pinned to SHAs, least-privilege permissions, weekly `npm audit`, monthly Dependabot.
- **Docs:** `SECURITY.md`, `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`.
