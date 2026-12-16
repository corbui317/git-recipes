import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// deploy/poll.sh against a fake `docker`: health comes from $HEALTH, and the new image overwrites data/db.
const fakeDocker = `#!/bin/bash
echo "$*" >> "$CALLS"
case "$1 $2" in
  "buildx imagetools") echo sha256:new ;;
  "inspect -f") echo "$HEALTH" ;;
  "compose up") [ "$3 $4" = "-d --remove-orphans" ] && echo bad > data/db ;;
esac
exit 0`;

function poll(health: string) {
  const dir = mkdtempSync(join(tmpdir(), 'poll-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data/db'), 'good');
  writeFileSync(join(bin, 'docker'), fakeDocker);
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n');
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'sleep'), 0o755);
  const calls = join(dir, 'calls');
  execFileSync('bash', ['deploy/poll.sh', dir], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HEALTH: health, CALLS: calls, NOTIFY_URL: '' },
  });
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
  return { read, calls: read('calls').trim().split('\n'), backups: readdirSync(join(dir, 'backups')) };
}

test('a healthy image is deployed after a backup taken with the app stopped', () => {
  const { read, calls, backups } = poll('healthy');
  assert.equal(read('.deploy/deployed').trim(), 'sha256:new sha256:new');
  assert.equal(backups.length, 1);
  assert.equal(read(`backups/${backups[0]}/db`), 'good');
  assert.ok(calls.indexOf('compose stop') < calls.indexOf('compose up -d --remove-orphans'));
});

test('an unhealthy image is rolled back with its data and skipped', () => {
  const { read, calls } = poll('unhealthy');
  assert.equal(read('data/db'), 'good');
  assert.equal(read('.deploy/skipped').trim(), 'sha256:new sha256:new');
  assert.equal(read('.deploy/deployed'), '');
  assert.ok(calls.includes('tag git-recipes-api:previous ghcr.io/corbui317/git-recipes-api:main'));
  assert.ok(calls.includes('tag git-recipes-web:previous ghcr.io/corbui317/git-recipes-web:main'));
  assert.ok(calls.includes('pull -q ghcr.io/corbui317/git-recipes-web:main'));
  assert.equal(calls.at(-1), 'compose up -d --pull never');
});

test('.env is read as data: a hostile line is never run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'poll-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), '#!/bin/bash\nexit 1\n');
  chmodSync(join(bin, 'docker'), 0o755);
  writeFileSync(join(dir, '.env'), `FOO='it's'; touch ${dir}/pwned\n$(touch ${dir}/pwned2)\nNOTIFY_URL='http://127.0.0.1:9/x'\n`);
  execFileSync('bash', ['deploy/poll.sh', dir], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.ok(!existsSync(join(dir, 'pwned')) && !existsSync(join(dir, 'pwned2')));
});
