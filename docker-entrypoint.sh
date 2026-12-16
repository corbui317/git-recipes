#!/bin/sh
# Data made by older (root) versions is handed to the app user, then the app runs without root.
chown -R node:node /data
exec su-exec node "$@"
