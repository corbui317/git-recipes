# Changelog

Versions follow [SemVer](https://semver.org). Releases are tagged `vMAJOR.MINOR.PATCH`.

## Unreleased

- **Sharing:** a Share button on every recipe: a view-only link that needs no account (the Owner or an Admin turns it on and off), email, plain text, your phone's own share menu, and JSON. Export with full history moved there too.
- **API:** Fork a Recipe and Start a Branch can copy a chosen Version and save changes on top of it, in one step.
- **Cook mode:** Ingredients and Steps side by side (tabs on a phone), each scrolling and ticked off.
- **Cook mode keys:** arrows move, Space ticks, F changes the Recipe, Esc leaves and ? lists them, with small key hints on screen.
- **Keeping your place:** ticks, Step and Servings are kept on the device for 12 hours, with Carry on or Start again.
- **Changing a Recipe while cooking:** save what you did differently as a Fork or Branch and carry on cooking it. Amounts show at most 2 decimals.
- **Shopping list:** adding a Recipe unticks the lines it adds an amount to, so you see there is more to buy.
- **Importing:** fractions ("1/2", "1½"), comma decimals ("1,5 dl") and ranges ("2-3 cloves") come through right, and a page that fails to download says so.
- **Claude (MCP):** edits keep each Ingredient's and Step's history, a mistyped Conflict choice is refused, and a Cook log entry asks for its note.
- **Opening the app:** if the server can't be reached you're offered Retry instead of a sign-in page, and saving after your session expires keeps what you typed.
- **Recipe page:** each recipe opens fresh, incoming changes belong to the Branch on screen, throwing away a Branch asks first, and a missing recipe says so.
- **Cooking and editing:** Cook mode lets you retype Servings, Save works once per press, search matches what you last typed, and screens show why they could not load.
- **Saving a recipe:** if someone else saved first, the editor says who, keeps what you typed and offers Save anyway. Claude must say which Version its edit started from.
- **Small fixes:** Claude can save back a whole Recipe that has no prep or cook time, "1 to 2-inch piece" imports without a stray dash, and Enter retries a failed search.
- **Today** is your own date, and old error messages clear once something works.
- **Dark mode** covers date pickers, scrollbars and the phone browser's toolbar, and a changed app icon shows after a deploy.
- **Admins:** "signed out everywhere" and "made an Admin" are labelled in the activity log, removing a Cook who isn't there is an error, and command-line names ignore capitals.
- **API:** bad bodies, Conflict choices and Cook log dates answer 400.
- **Server owners:** the app now refuses to start with a damaged `data/secret` file (empty, short or not hex). The message names the file; deleting it signs everyone out. Every merge publishes all three images, and a failed deploy keeps the right version to roll back to.

## 3.0.0

Rebuilt on openGym's stack, defences and standards. Data migrates forward; everyone signs in again once.

- **Security:** signed session cookies with sign-out-everywhere, origin-checked writes, scrypt with a hash queue, sign-in throttle, activity log, security headers, length limits, all-or-nothing saves for fork, merge, pull and shopping list.
- **Passkeys** and one-time **device codes**.
- **API tokens** (`grt_`), scoped, with a documented `api/openapi.yaml`.
- **React + Vite front end** served by nginx; separate `api` and `web` containers.
- **MCP server** (stdio and HTTP) so Claude can work with recipes ([docs/MCP.md](docs/MCP.md)).
- **CI:** strict `tsc` for api, web and mcp, actions pinned to SHAs, least-privilege permissions, weekly `npm audit`, monthly Dependabot.
- **Docs:** `SECURITY.md`, `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`.
