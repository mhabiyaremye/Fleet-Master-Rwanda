#!/usr/bin/env node
'use strict';
// Read-only audit by default. Apply requires the exact reviewed manifest digest.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const REPO = 'mhabiyaremye/Fleet-Master-Rwanda';
const BASE = 'master';
const URL = `https://github.com/${REPO}.git`;
const RETAIN = new Set([BASE, 'dev/adm-06d2b1-dependency-adoption', 'docs/repo-01-governance', 'feat/dbt-g3-04a-session-identity', 'codespace-bookish-space-goldfish-v6v5wgxp7qpwhx7vv']);
const SHA = /^[a-f0-9]{40}$/;
const ACK = 'I_REVIEWED_EXTERNAL_DEPENDENCIES_AND_APPROVE_EXACT_DELETIONS';
function fail(message) { throw new Error(message); }
function run(bin, args, cwd, codes = [0]) {
  const p = spawnSync(bin, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } });
  if (p.error) throw p.error;
  if (!codes.includes(p.status)) fail(`${bin} failed (exit ${p.status}): ${String(p.stderr).trim()}`);
  return p;
}
const gh = (args) => JSON.parse(run('gh', ['api', '--hostname', 'github.com', ...args]).stdout);
function pages(endpoint) {
  const p = gh(['--paginate', '--slurp', endpoint]);
  if (!Array.isArray(p) || !p.length || !p.every(Array.isArray)) fail('Unexpected paginated GitHub response');
  return p.flat();
}
function parseManifest(bytes) {
  const s = bytes.toString('utf8');
  const master = /Master `([a-f0-9]{40})`/.exec(s)?.[1];
  const entries = [...s.matchAll(/^\| `([^`]+)` \| `([a-f0-9]{40})` \| 0 \|$/gm)].map(m => [m[1], m[2]]);
  const map = new Map(entries);
  if (!master || !entries.length || map.size !== entries.length || entries.some(([n]) => RETAIN.has(n))) fail('Invalid or unsafe manifest');
  return { master, map, digest: crypto.createHash('sha256').update(bytes).digest('hex') };
}
function disposition(b, open, ancestor, manifest) {
  if (RETAIN.has(b.name)) return 'RETAIN_EXPLICIT';
  if (b.protected !== false) return 'RETAIN_PROTECTED_OR_UNKNOWN';
  if (open.has(b.name)) return 'RETAIN_OPEN_PR';
  if (!ancestor) return 'RETAIN_UNMERGED';
  if (!manifest) return 'ANCESTRY_CANDIDATE';
  if (!manifest.map.has(b.name)) return 'RETAIN_NOT_APPROVED';
  if (manifest.map.get(b.name) !== b.commit.sha) return 'HOLD_TIP_CHANGED';
  return 'MANIFEST_CANDIDATE';
}
function snapshot() {
  const meta = gh([`repos/${REPO}`]);
  if (meta.full_name?.toLowerCase() !== REPO.toLowerCase() || meta.default_branch !== BASE || meta.archived !== false) fail('Repository/default branch mismatch or archived state unknown');
  const branches = pages(`repos/${REPO}/branches?per_page=100`);
  const pulls = pages(`repos/${REPO}/pulls?state=open&per_page=100`);
  const map = new Map();
  for (const b of branches) {
    if (typeof b.name !== 'string' || !SHA.test(b.commit?.sha) || typeof b.protected !== 'boolean' || map.has(b.name)) fail('Invalid branch data');
    map.set(b.name, b);
  }
  if (!map.has(BASE)) fail('Master missing');
  const open = new Set();
  for (const p of pulls) {
    if (typeof p.head?.ref !== 'string' || typeof p.base?.ref !== 'string') fail('Unknown PR dependency');
    // Conservatively retain same-named refs even when the PR is from a fork.
    open.add(p.head.ref); open.add(p.base.ref);
  }
  return { map, open, master: map.get(BASE).commit.sha };
}
function verifyRemote(git, snap) {
  const result = git(['ls-remote', '--heads', 'origin']).stdout.trim();
  const remote = new Map(result.split('\n').filter(Boolean).map(line => {
    const [sha, ref] = line.split('\t');
    if (!SHA.test(sha) || !ref?.startsWith('refs/heads/')) fail('Unexpected remote ref');
    return [ref.slice(11), sha];
  }));
  if (remote.size !== snap.map.size || [...snap.map].some(([n, b]) => remote.get(n) !== b.commit.sha)) fail('Remote changed during audit; restart');
}
function selfTest() {
  const a = 'a'.repeat(40), b = 'b'.repeat(40);
  const m = parseManifest(Buffer.from(`Master \`${a}\`\n| \`dev/old\` | \`${b}\` | 0 |\n`));
  const branch = { name: 'dev/old', commit: { sha: b }, protected: false };
  assert.equal(disposition(branch, new Set(), true, m), 'MANIFEST_CANDIDATE');
  assert.equal(disposition({ ...branch, protected: true }, new Set(), true, m), 'RETAIN_PROTECTED_OR_UNKNOWN');
  assert.equal(disposition({ ...branch, protected: undefined }, new Set(), true, m), 'RETAIN_PROTECTED_OR_UNKNOWN');
  assert.equal(disposition(branch, new Set(['dev/old']), true, m), 'RETAIN_OPEN_PR');
  assert.equal(disposition(branch, new Set(), false, m), 'RETAIN_UNMERGED');
  assert.equal(disposition({ ...branch, commit: { sha: a } }, new Set(), true, m), 'HOLD_TIP_CHANGED');
  assert.equal(disposition({ ...branch, name: BASE }, new Set(), true, m), 'RETAIN_EXPLICIT');
  assert.throws(() => parseManifest(Buffer.from(`Master \`${a}\`\n| \`master\` | \`${b}\` | 0 |\n`)));
  console.log('REPO_HYGIENE_SELF_TEST_PASS');
}
function main() {
  const [mode = 'audit', approval, ack, ...rest] = process.argv.slice(2);
  if (mode === 'self-test' && !approval) return selfTest();
  if (!['audit', 'live', 'apply'].includes(mode) || rest.length || (mode !== 'apply' && (approval || ack))) fail('Usage: node scripts/repo-hygiene.cjs audit | live | self-test | apply <manifest-sha256> <approval-phrase>');
  const manifest = mode === 'live' ? null : parseManifest(fs.readFileSync(path.resolve(__dirname, '../docs/REPOSITORY_BRANCH_INVENTORY.md')));
  if (mode === 'apply' && (approval !== manifest.digest || ack !== ACK)) fail('Explicit manifest digest and external-dependency approval phrase required');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fmr-hygiene-'));
  const git = (args, codes) => run('git', ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', ...args], tmp, codes);
  try {
    const snap = snapshot();
    if (manifest && snap.master !== manifest.master) fail('Master differs from reviewed manifest; regenerate evidence');
    git(['init', '--bare', '-q']); git(['remote', 'add', 'origin', URL]);
    git(['fetch', '--no-tags', 'origin', '+refs/heads/*:refs/remotes/origin/*']);
    verifyRemote(git, snap);
    const rows = [];
    for (const [name, b] of [...snap.map].sort(([a], [z]) => a.localeCompare(z))) {
      const tip = git(['rev-parse', '--verify', `refs/remotes/origin/${name}`]).stdout.trim();
      if (tip !== b.commit.sha) fail('Fetched branch tip differs from API snapshot');
      const unique = Number(git(['rev-list', '--count', `${snap.master}..${tip}`]).stdout.trim());
      const ancestor = git(['merge-base', '--is-ancestor', tip, snap.master], [0, 1]).status === 0;
      if (!Number.isSafeInteger(unique) || unique < 0 || ancestor !== (unique === 0)) fail('Ancestry checks disagree');
      rows.push({ name, tip, protected: b.protected, openPR: snap.open.has(name), unique, disposition: disposition(b, snap.open, ancestor, manifest) });
    }
    const eligible = rows.filter(r => r.disposition === 'MANIFEST_CANDIDATE');
    const blocked = manifest ? [...manifest.map].filter(([n]) => !eligible.some(r => r.name === n)).map(([n]) => n) : [];
    const counts = Object.create(null);
    for (const r of rows) counts[r.disposition] = (counts[r.disposition] || 0) + 1;
    console.log(JSON.stringify({ repository: REPO, master: snap.master, manifestSHA256: manifest?.digest ?? null, counts, blocked, branches: rows }, null, 2));
    if (mode !== 'apply') { if (blocked.length) process.exitCode = 2; return; }
    if (blocked.length || eligible.length !== manifest.map.size) fail('At least one approved candidate is no longer eligible; nothing deleted');
    // Fresh preflight: protection, active PR dependencies, exact refs and master.
    const fresh = snapshot(); verifyRemote(git, fresh);
    if (fresh.master !== snap.master || fresh.map.size !== snap.map.size || [...snap.map].some(([n, b]) => fresh.map.get(n)?.commit.sha !== b.commit.sha)) fail('Remote inventory changed; nothing deleted');
    if (eligible.some(r => fresh.map.get(r.name)?.protected !== false || fresh.open.has(r.name) || RETAIN.has(r.name))) fail('Protection or PR dependencies changed; nothing deleted');
    const leases = eligible.map(r => `--force-with-lease=refs/heads/${r.name}:${r.tip}`);
    const deletes = eligible.map(r => `:refs/heads/${r.name}`);
    // Exact deletion leases, not forced updates. No fallback to partial/non-atomic push.
    const args = ['push', '--atomic', ...leases, 'origin', ...deletes];
    git(['push', '--dry-run', '--atomic', ...leases, 'origin', ...deletes]);
    git(args);
    const after = snapshot(); verifyRemote(git, after);
    if (eligible.some(r => after.map.has(r.name)) || !after.map.has(BASE) || after.master !== snap.master) fail('Post-delete verification differs; stop and inspect actual remote state');
    console.log(JSON.stringify({ deleted: eligible.length, remaining: after.map.size, master: after.master }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
try { main(); } catch (err) { console.error(`STOP: ${err.message}`); process.exitCode = 1; }
