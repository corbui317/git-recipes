# Contributing

- **Stay dependency-light.** Use the standard library and what's installed. Adding a runtime dependency needs a reason in the PR. The MCP SDK lives only in `mcp/`.
- **Match the style** of the code around you, and use the words in [GLOSSARY.md](GLOSSARY.md).
- **Logic gets a test beside it.** The api uses `node --test` in `test/`; the web uses Vitest next to each helper in `web/src/lib/`.
- **Every route is in `api/openapi.yaml`.** A test fails if the file and the route table disagree.
- **Don't commit `data/`**, `.env` files, tokens or secrets.
- **Record decisions** that are hard to reverse as an ADR in `docs/adr/`.

## Checks

```sh
npm ci && npm run typecheck && npm test        # api
(cd web && npm ci && npm run build && npm test)  # web (build runs strict tsc)
(cd mcp && npm ci && npm run typecheck && npm test)
```

Actions in workflows must be pinned to a commit SHA with the version in a comment. Dependabot keeps them current.

Report security problems privately, as in [SECURITY.md](SECURITY.md).
