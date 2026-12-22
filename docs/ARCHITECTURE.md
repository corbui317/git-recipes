# Architecture

Git Recipes is a self-hosted cookbook. Recipe history lives in SQLite, not git ([ADR 0002](adr/0002-history-in-sqlite-not-git.md)).

## Containers

```mermaid
flowchart LR
  B[Browser] -->|:3000| W[web: nginx + React app]
  C[Claude / scripts] -->|Bearer grt_ token| W
  W -->|/api| A[api: node:http + SQLite]
  W -->|/mcp| M[mcp: Streamable HTTP]
  M -->|/api/token/*| A
  S[Claude Desktop, stdio] -->|grt_ token| W
  A --- D[(data volume: SQLite, secret, covers)]
```

`web` is the only published port. `mcp` is opt-in (`COMPOSE_PROFILES=mcp`). See [ADR 0005](adr/0005-api-and-web-containers.md).

## A request through the api

```mermaid
flowchart TD
  R[Request] --> RT[Route table]
  RT --> AU{Credential}
  AU -- session cookie --> O{Write?}
  O -- yes --> CS[Origin check]
  O -- no --> SV
  CS --> SV[Check HMAC and session_version]
  AU -- grt_ token on /api/token/* --> TK[Hash lookup, expiry, scope]
  SV --> H[Handler]
  TK --> H
  H --> T[(One transaction per multi-row change)]
  H --> L[Activity log]
```

Routes are a table of method, pattern, handler and options: `open` (no sign-in), `image` (takes an image body) and the token scope that may use it. `api/openapi.yaml` documents every route, and a test keeps the two in step.

## Recipe history

```mermaid
flowchart LR
  V1[Version 1] --> V2[Version 2] --> V3[Version 3]
  V2 --> B1[Branch version]
  V3 -. Fork .-> F[Forked Recipe]
  V3 -. Pull .-> F
```

Each Recipe's pointer moves to its newest Version. Fork, merge, pull and restore add Versions and never rewrite earlier ones.

## Where things live

| Path | What |
| --- | --- |
| `src/` | The api: routes, auth, sessions, passkeys, tokens, history, merge |
| `web/` | React 19 + Vite app, served by nginx |
| `mcp/` | MCP server, stdio and HTTP ([MCP.md](MCP.md)) |
| `deploy/` | Server install and the poll-and-roll-back timer |
| `docs/adr/` | Decisions and their reasons |
