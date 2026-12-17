# The security model follows openGym

Git Recipes adopts [openGym](https://github.com/DuarteSantos8/openGym)'s security model nearly point for point: signed session cookies with a per-Cook version, origin-checked writes, a sign-in throttle, strict password hashing, passkeys with device codes, scoped hashed API tokens, an activity log, and a `SECURITY.md` that says plainly what isn't protected.

Why: a self-hosted app that auto-deploys to a home server and holds people's data needs defences written down and tested, and openGym is a small, reviewed reference with the same shape (plain Node, one database, a front-end container). Copying a known model beats inventing one.

Costs: no per-device session revocation, an in-memory throttle that resets on restart, and no encryption at rest. These are listed in `SECURITY.md` rather than hidden. Where this model and a future need disagree, a new ADR replaces this one.
