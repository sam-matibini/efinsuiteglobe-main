#!/usr/bin/env node
// Usage:
//   node scripts/supabase-deploy.mjs status
//   node scripts/supabase-deploy.mjs deploy [--changed <from..to>] [--migrations a.sql,b.sql]
//                                           [--functions a,b|all] [--dry-run] [--yes]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || 'boskmqywofwekszhgryb';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
// Pin this (e.g. "2.40.7") once you know a working version.
const CLI_VERSION = process.env.SUPABASE_CLI_VERSION || 'latest';
const MIGRATIONS_DIR = 'supabase/migrations';
const FUNCTIONS_DIR = 'supabase/functions';
const API = 'https://api.supabase.com/v1';
const ZERO_SHA = /^0+$/;

// ---------- helpers ----------
function die(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}
const csv = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

// ---------- args ----------
const [command, ...rest] = process.argv.slice(2);
const opts = { changed: '', migrations: '', functions: '', dryRun: false, yes: false };
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === '--dry-run') opts.dryRun = true;
  else if (a === '--yes') opts.yes = true;
  else if (a === '--changed') opts.changed = rest[++i] ?? '';
  else if (a === '--migrations') opts.migrations = rest[++i] ?? '';
  else if (a === '--functions') opts.functions = rest[++i] ?? '';
  else die(`Unknown argument: ${a}`);
}
if (!['status', 'deploy'].includes(command)) die('Usage: supabase-deploy.mjs <status|deploy> [options]');
if (!TOKEN) die('SUPABASE_ACCESS_TOKEN is not set.');

async function sql(query) {
  const res = await fetch(`${API}/projects/${PROJECT_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Management API ${res.status}: ${text}`);
  return text ? JSON.parse(text) : [];
}

const versionOf = (file) => file.split('_')[0];
const nameOf = (file) => file.replace(/^\d+_/, '').replace(/\.sql$/, '');

async function recordedVersions() {
  const rows = await sql('select version from supabase_migrations.schema_migrations');
  return new Set(rows.map((r) => String(r.version)));
}

function allFunctions() {
  return readdirSync(FUNCTIONS_DIR)
    .filter((n) => !n.startsWith('_') && statSync(path.join(FUNCTIONS_DIR, n)).isDirectory())
    .sort();
}

// ---------- selection ----------
function resolveRange(range) {
  let [from, to] = range.split('..');
  if (!to) die(`Invalid range "${range}" (expected from..to).`);
  if (!from || ZERO_SHA.test(from)) {
    // New branch / force push: fall back to the parent of the head commit.
    try { from = git('rev-parse', `${to}~1`); }
    catch { die(`Cannot resolve a base for range "${range}".`); }
    console.log(`ℹ Base commit unusable, comparing against ${from}`);
  } else {
    try { git('cat-file', '-e', `${from}^{commit}`); }
    catch {
      from = git('rev-parse', `${to}~1`);
      console.log(`ℹ Base commit not found, using ${from}`);
    }
  }
  return `${from}..${to}`;
}

function select() {
  let migrations = [];
  let functions = [];

  if (opts.changed) {
    const range = resolveRange(opts.changed);

    migrations = git('diff', '--name-only', '--diff-filter=A', range, '--', MIGRATIONS_DIR)
      .split('\n')
      .filter((f) => f.endsWith('.sql'))
      .map((f) => path.basename(f));

    const changedFiles = git('diff', '--name-only', '--diff-filter=ACMR', range, '--', FUNCTIONS_DIR)
      .split('\n')
      .filter(Boolean);
    const topLevel = (f) => path.relative(FUNCTIONS_DIR, f).split(path.sep)[0];

    if (changedFiles.some((f) => topLevel(f).startsWith('_'))) {
      console.log('ℹ Shared function code (supabase/functions/_*) changed — deploying ALL functions.');
      functions = allFunctions();
    } else {
      functions = [...new Set(changedFiles.map(topLevel))];
    }
  }

  if (opts.migrations) migrations = csv(opts.migrations);
  if (opts.functions) functions = opts.functions === 'all' ? allFunctions() : csv(opts.functions);

  // Drop functions that no longer exist (deleted in the push) or aren't functions.
  functions = functions.filter((f) => {
    const ok = existsSync(path.join(FUNCTIONS_DIR, f, 'index.ts'));
    if (!ok) console.log(`⚠ Skipping "${f}": ${FUNCTIONS_DIR}/${f}/index.ts not found.`);
    return ok;
  });

  return { migrations: migrations.sort(), functions: functions.sort() };
}

// ---------- actions ----------
async function applyMigrations(files) {
  const recorded = await recordedVersions();
  const todo = [];
  for (const f of files) {
    const file = path.join(MIGRATIONS_DIR, f);
    if (!existsSync(file)) die(`Migration not found: ${file}`);
    if (recorded.has(versionOf(f))) console.log(`  • ${f} already recorded — skipping`);
    else todo.push(f);
  }
  console.log(`Migrations (${todo.length}):`);
  for (const f of todo) {
    console.log(`  → ${f}`);
    if (opts.dryRun) continue;
    const body = readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    const tag = `m${Date.now()}`;
    const record =
      `insert into supabase_migrations.schema_migrations (version, name, statements) ` +
      `values ('${versionOf(f)}', '${nameOf(f).replace(/'/g, "''")}', array[$${tag}$${body}$${tag}$])`;
    // One request = one transaction: the SQL and its bookkeeping row succeed or fail together.
    await sql(`${body}\n;\n${record};`);
    console.log(`  ✔ applied ${f}`);
  }
}

function deployFunctions(names) {
  console.log(`Edge functions (${names.length}): ${names.join(', ') || '—'}`);
  const failed = [];
  for (const name of names) {
    if (opts.dryRun) { console.log(`  → would deploy ${name}`); continue; }
    const args = ['--yes', `supabase@${CLI_VERSION}`, 'functions', 'deploy', name,
      '--project-ref', PROJECT_REF, '--use-api'];
    if (opts.yes) args.push('--yes'); // this one is for the Supabase CLI, not npx
    const r = spawnSync('npx', args, { stdio: 'inherit', env: process.env });
    if (r.status === 0) console.log(`  ✔ deployed ${name}`);
    else { console.error(`  ✖ failed ${name} (exit ${r.status})`); failed.push(name); }
  }
  if (failed.length) die(`Failed functions: ${failed.join(', ')}`);
}

// ---------- main ----------
console.log(`Supabase project: ${PROJECT_REF}`);

if (command === 'status') {
  const recorded = await recordedVersions();
  const local = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const pending = local.filter((f) => !recorded.has(versionOf(f)));
  console.log(`Recorded: ${recorded.size} · Local: ${local.length} · Pending: ${pending.length}`);
  pending.forEach((f) => console.log(`  • pending: ${f}`));
  process.exit(0);
}

const { migrations, functions } = select();
console.log(`Selected migrations: ${migrations.join(', ') || '—'}`);
console.log(`Selected functions:  ${functions.join(', ') || '—'}`);

if (!opts.yes && !opts.dryRun && !process.stdout.isTTY && (migrations.length || functions.length)) {
  die('Refusing to deploy to production without --yes (stdout is not a terminal).');
}

await applyMigrations(migrations); // migrations first, so functions see the new schema
deployFunctions(functions);
console.log('✔ Done');