#!/usr/bin/env node
/**
 * Load test for a running installation. It signs in once and then lets a number of
 * "people" use the app at the same time for a while, reading the screens an office
 * user opens most. It only reads: nothing is created, changed or deleted.
 *
 * Usage (Node 22 or newer, no installation needed):
 *
 *   LOAD_EMAIL=you@company.com LOAD_PASSWORD='your password' \
 *     node tools/load/load-test.mjs --url https://app.your-company.com --users 25 --seconds 60
 *
 * Options:
 *   --url      where the app is (the same address people open)            required
 *   --users    how many people use it at the same time                    default 10
 *   --seconds  how long the test runs (10 to 600)                         default 30
 *   --think    pause of each person between two screens, in milliseconds  default 1000
 *   --json     also write the full result to this file
 *
 * Sign in with a Super Admin or Admin account, given in LOAD_EMAIL and LOAD_PASSWORD.
 *
 * What the numbers mean is explained in docs/guides/module-8-deployment-and-hardening.md.
 * The result describes THIS server with THIS data at THIS moment. It is not a promise for
 * any other server.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    users: { type: 'string', default: '10' },
    seconds: { type: 'string', default: '30' },
    think: { type: 'string', default: '1000' },
    json: { type: 'string' },
  },
});
const fail = (message) => {
  console.error(`\n${message}\n`);
  process.exit(2);
};
if (!values.url) fail('Give the address of the app with --url, for example --url https://app.your-company.com');
const email = process.env.LOAD_EMAIL;
const password = process.env.LOAD_PASSWORD;
if (!email || !password) fail('Put the account to sign in with in LOAD_EMAIL and LOAD_PASSWORD.');
const users = Number(values.users);
const seconds = Number(values.seconds);
const think = Number(values.think);
if (!Number.isInteger(users) || users < 1 || users > 2000) fail('--users must be a whole number from 1 to 2000.');
if (!Number.isFinite(seconds) || seconds < 10 || seconds > 600) fail('--seconds must be from 10 to 600 (the sign-in used for the test lasts 15 minutes).');
if (!Number.isFinite(think) || think < 0) fail('--think must be 0 or more.');

const api = `${values.url.replace(/\/+$/, '')}/api/v1`;
const TIMEOUT_MS = 30_000;

async function call(path, token) {
  const started = performance.now();
  try {
    const response = await fetch(`${api}${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    return { status: response.status, ms: performance.now() - started, text };
  } catch (error) {
    return { status: 0, ms: performance.now() - started, text: '', error: error.name === 'TimeoutError' ? 'timeout' : (error.cause?.code ?? error.message) };
  }
}

// --- Sign in once -------------------------------------------------------------------
const signIn = await fetch(`${api}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ identifier: email, password }),
}).catch((error) => fail(`The app could not be reached at ${values.url}: ${error.cause?.code ?? error.message}`));
if (!signIn.ok) fail(`Sign-in was refused (${signIn.status}). Check LOAD_EMAIL and LOAD_PASSWORD.`);
const session = await signIn.json();
const token = session.accessToken;
const role = session.user.role;
if (role === 'ENGINEER') fail('Sign in with a Super Admin or Admin account. An engineer sees too few screens for this test.');

// --- The screens people open, and how often compared with each other -----------------
const first = JSON.parse((await call('/inspections?page=1&limit=1', token)).text || '{}').data?.[0];
const screens = [
  { name: 'Inspections list', path: '/inspections?page=1&limit=25', weight: 5 },
  { name: 'Notifications', path: '/notifications?limit=30', weight: 3 },
  { name: 'Dashboard', path: role === 'SUPER_ADMIN' ? '/super-admin/dashboard' : '/admin/dashboard', weight: 2 },
  { name: 'Projects list', path: '/b2b/projects', weight: 2 },
  { name: 'Reports list', path: '/reports', weight: 1 },
  { name: 'Analytics', path: '/analytics', weight: 1 },
  { name: 'Who am I', path: '/auth/me', weight: 1 },
  ...(first
    ? [
        { name: 'One inspection', path: `/inspections/${first.id}`, weight: 3 },
        { name: 'Its checklist', path: `/inspections/${first.id}/checklist`, weight: 2 },
      ]
    : []),
];
const wheel = screens.flatMap((screen) => Array(screen.weight).fill(screen));

// --- Run -----------------------------------------------------------------------------
const results = new Map(screens.map((screen) => [screen.name, { times: [], statuses: {}, errors: {} }]));
const deadline = performance.now() + seconds * 1000;
let limited = 0;

async function person(index) {
  // People do not all click in the same instant.
  await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(think, 1000)));
  let step = index;
  while (performance.now() < deadline) {
    const screen = wheel[step++ % wheel.length];
    const outcome = await call(screen.path, token);
    const bucket = results.get(screen.name);
    bucket.times.push(outcome.ms);
    const key = outcome.status === 0 ? `no answer (${outcome.error})` : String(outcome.status);
    bucket.statuses[key] = (bucket.statuses[key] ?? 0) + 1;
    if (outcome.status === 429) limited++;
    if (think > 0) await new Promise((resolve) => setTimeout(resolve, think * (0.5 + Math.random())));
  }
}

console.log(`\nLoad test of ${values.url}`);
console.log(`${users} people at the same time for ${seconds} seconds, about ${think} ms between screens, signed in as ${session.user.name} (${role}).\n`);
const began = performance.now();
await Promise.all(Array.from({ length: users }, (_, index) => person(index)));
const elapsed = (performance.now() - began) / 1000;

// --- Report --------------------------------------------------------------------------
const percentile = (sorted, p) => (sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]);
const rows = [];
const everything = [];
let total = 0;
let good = 0;
for (const [name, bucket] of results) {
  const sorted = [...bucket.times].sort((a, b) => a - b);
  everything.push(...sorted);
  const ok = Object.entries(bucket.statuses).filter(([status]) => status.startsWith('2')).reduce((sum, [, count]) => sum + count, 0);
  total += sorted.length;
  good += ok;
  rows.push({ screen: name, requests: sorted.length, failed: sorted.length - ok, 'typical ms': Math.round(percentile(sorted, 50)), '95% under ms': Math.round(percentile(sorted, 95)), '99% under ms': Math.round(percentile(sorted, 99)), 'slowest ms': Math.round(sorted.at(-1) ?? 0) });
}
everything.sort((a, b) => a - b);
console.table(rows);
const summary = {
  url: values.url,
  at: new Date().toISOString(),
  users,
  seconds: Math.round(elapsed),
  thinkMs: think,
  requests: total,
  failed: total - good,
  requestsPerSecond: Math.round((total / elapsed) * 10) / 10,
  typicalMs: Math.round(percentile(everything, 50)),
  p95Ms: Math.round(percentile(everything, 95)),
  p99Ms: Math.round(percentile(everything, 99)),
  slowestMs: Math.round(everything.at(-1) ?? 0),
  statuses: Object.fromEntries([...results].flatMap(([, bucket]) => Object.entries(bucket.statuses)).reduce((map, [status, count]) => map.set(status, (map.get(status) ?? 0) + count), new Map())),
};
console.log(`In all: ${summary.requests} requests in ${summary.seconds} s (${summary.requestsPerSecond} a second), ${summary.failed} failed.`);
console.log(`Answer times: typical ${summary.typicalMs} ms, 95% under ${summary.p95Ms} ms, 99% under ${summary.p99Ms} ms, slowest ${summary.slowestMs} ms.`);
console.log('Answers by kind:', summary.statuses);
if (limited > 0) {
  console.log(`\n${limited} requests were answered 429: the server's rate limit stopped them. Every "person" in this test`);
  console.log('comes from this one computer, and the limit counts per address. To measure the server itself, run the');
  console.log('test against a test copy with RATE_LIMIT_PER_MINUTE raised, or use fewer --users or a longer --think.');
}
if (values.json) {
  writeFileSync(values.json, JSON.stringify({ summary, screens: rows }, null, 2));
  console.log(`\nFull result written to ${values.json}`);
}
process.exit(summary.failed > 0 ? 1 : 0);
