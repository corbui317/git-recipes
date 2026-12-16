# An api container and a web container

Supersedes [0003](0003-typescript-node-single-container.md).

The app is now two containers. `api` is the TypeScript server (plain `node:http` and SQLite) and serves only `/api`. `web` is nginx serving the built React app, proxying `/api` (and `/mcp`, when that opt-in container exists) to the other containers, and setting the page headers. The browser only ever talks to `web`, on port 3000. The `api` has no published port.

Why: the page headers and static files are nginx's job, and a front end with real components, routing and a build step is easier to keep correct than hand-built HTML strings. React 19 with Vite, React Router (hash routes, so existing links keep working) and Zustand, in strict TypeScript. The CSP has no `unsafe-inline` for scripts. Logic that is easy to get wrong lives in pure helpers in `web/src/lib/`, each with a Vitest test beside it, and `lib/api.ts` is the only code that calls the server.

What stays from 0003: TypeScript end to end, SQLite on a volume, a small dependency list. What goes: the server no longer serves pages, so the browser and the server no longer share code through one `public/` folder.

Costs: two images to publish and deploy (`poll.sh` treats a change to either as a new version and rolls both back together), and a build step for the front end. The app is online only: the service worker caches the app shell, never recipes or API answers.
