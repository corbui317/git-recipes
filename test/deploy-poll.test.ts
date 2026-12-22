import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// deploy/poll.sh against a fake `docker`: health comes from $HEALTH, and the new image overwrites data/db.
// Each local tag is a file in $TAGS holding an image id: `pull` moves a tag to "<name>-new" ("$FAIL_PULL" fails), `tag` copies it.
const fakeDocker = `#!/bin/bash
echo "$*" >> "$CALLS"
f() { echo "$TAGS/\${1//\//_}"; }
case "$1 $2" in
  "buildx imagetools") echo sha256:new ;;
  "inspect -f") echo "$HEALTH" ;;
  "compose up") [ "$3 $4" = "-d --remove-orphans" ] && echo bad > data/db ;;
  "tag "*) cp "$(f "$2")" "$(f "$3")" || exit 1 ;;
  "pull -q") case "$3" in *"\${FAIL_PULL:-none}"*) exit 1 ;; esac; n=\${3##*/git-recipes-}; echo "\${PULLED:-\${n%:*}-new}" > "$(f "$3")" ;;
  "image inspect") shift 4; for t; do cat "$(f "$t")" 2>/dev/null; done ;;
  "rmi "*) [ -z "$FAIL_RMI" ] || exit 1 ;;
esac
exit 0`;

const API = 'ghcr.io/corbui317/git-recipes-api:main';
const WEB = 'ghcr.io/corbui317/git-recipes-web:main';
const tagFile = (dir: string, tag: string) => join(dir, 'tags', tag.replaceAll('/', '_'));

function setup(tags: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'poll-'));
  const bin = join(dir, 'bin');
  for (const d of ['bin', 'data', 'tags']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'data/db'), 'good');
  writeFileSync(join(bin, 'docker'), fakeDocker);
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n');
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'sleep'), 0o755);
  for (const [tag, id] of Object.entries({ [API]: 'api-1', [WEB]: 'web-1', ...tags })) writeFileSync(tagFile(dir, tag), `${id}\n`);
  return dir;
}

function poll(health: string, dir = setup(), env: Record<string, string> = {}) {
  const calls = join(dir, 'calls');
  execFileSync('bash', ['deploy/poll.sh', dir], {
    env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HEALTH: health, CALLS: calls, TAGS: join(dir, 'tags'), NOTIFY_URL: '', ...env },
  });
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
  const image = (tag: string) => readFileSync(tagFile(dir, tag), 'utf8').trim();
  return { read, image, calls: read('calls').trim().split('\n'), backups: readdirSync(join(dir, 'backups')) };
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

test('a failed download leaves the running images as the ones to roll back to', () => {
  const dir = setup();
  assert.throws(() => poll('healthy', dir, { FAIL_PULL: 'web' })); // the script exits 1
  const { image } = poll('unhealthy', dir);
  assert.equal(image(API), 'api-1');
  assert.equal(image(WEB), 'web-1');
});

const previous = { 'git-recipes-api:previous': 'api-0', 'git-recipes-web:previous': 'web-0' };
const removed = (calls: string[]) => calls.filter((c) => c.startsWith('rmi '));

test('a healthy deploy removes only the images that used to be previous', () => {
  const { calls } = poll('healthy', setup(previous));
  assert.deepEqual(removed(calls), ['rmi api-0', 'rmi web-0']);
  assert.ok(!calls.some((c) => c.includes('prune')));
});

test('an image that is still current or previous is not removed', () => {
  // The last deploy changed only the web, so the running api is also the old "previous" one.
  const { calls } = poll('healthy', setup({ ...previous, 'git-recipes-api:previous': 'api-1' }));
  assert.deepEqual(removed(calls), ['rmi web-0']);
});

test('a failed removal does not fail the deploy', () => {
  const { read } = poll('healthy', setup(previous), { FAIL_RMI: '1' });
  assert.equal(read('.deploy/deployed').trim(), 'sha256:new sha256:new');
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
