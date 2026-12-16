# TypeScript on Node, in a single container

> Superseded by [0005](0005-api-and-web-containers.md).

The app is written in TypeScript end to end (server and browser share the recipe types and the comparison/merge logic) and runs as one Node container in the compose stack, with its SQLite file on a volume. Chosen for being lightweight and reusable: one language, one process, one container.
