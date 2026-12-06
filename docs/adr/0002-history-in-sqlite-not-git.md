# Recipe history lives in SQLite, not in git

Versions, branches, forks, merges and pulls are rows in the app's own SQLite database; no recipe is a real git repository. Merges, pulls and comparisons work per ingredient and per step, which git's line-based model can't do without a custom merge layer, and searching by title, ingredient, tag and category across every recipe is a plain query. SQLite keeps the whole app self-contained: one container and one data file to back up, no separate database server.

## Considered Options

- **A git repository per recipe**: closest to the "git-style" pitch, but needs git in the container, a structured-merge layer on top, and a separate index for search.
- **Postgres**: more capable than needed for one household's server, and adds a second container.
