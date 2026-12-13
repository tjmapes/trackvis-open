#!/usr/bin/env node
/**
 * Drafts a changelog entry from recent git commits.
 * Usage: node scripts/draft-changelog.mjs
 *
 * Reads commits since the last changelog entry date, groups them,
 * and prints a JSON block ready to prepend into public/changelog.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const changelogPath = path.join(root, 'public/changelog.json');

const { entries } = JSON.parse(fs.readFileSync(changelogPath, 'utf8'));
const lastDate = entries[0]?.date;

const since = lastDate ? `--after="${lastDate}"` : '--max-count=30';
const log = execSync(`git log ${since} --pretty=format:"%s"`, { cwd: root }).toString().trim();
const commits = log ? log.split('\n').filter(Boolean) : [];

if (!commits.length) {
  console.log('No commits since last changelog entry. Nothing to draft.');
  process.exit(0);
}

const today = new Date().toISOString().slice(0, 10);

const draft = {
  id: today,
  date: today,
  title: 'Untitled release',
  tag: 'feature',
  summary: 'Brief public-facing summary of this release.',
  items: commits
    .filter(c => !/^merge/i.test(c))
    .slice(0, 10)
    .map(c => c.replace(/^(fix|feat|chore|refactor|style|docs|test)[:(]\s*/i, '').trim())
    .map(c => c.charAt(0).toUpperCase() + c.slice(1))
};

console.log('\nPaste this at the TOP of the "entries" array in public/changelog.json:\n');
console.log(JSON.stringify(draft, null, 2));
console.log('\nEdit title, summary, tag (feature | design | fix | performance), and items before committing.\n');
