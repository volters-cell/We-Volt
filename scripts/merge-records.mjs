#!/usr/bin/env node
/*
 * Two jobs wrote to the same file of data/: keep what each of them changed.
 *
 *   git diff --name-only --diff-filter=U | node scripts/merge-records.mjs
 *
 * push-changes.sh calls it in the middle of a replay, when git holds three
 * versions of a file: the one both jobs started from, the one that is on the
 * branch by now, and the one this job wrote.
 *
 * It used to take this job's file whole. On 22 December 2026 a job that quotes
 * what the votes ask for ran for two hours; meanwhile another put a French
 * title into English, and the first one's file, older in everything but its
 * quotes, brought the French back. So it is settled field by field: what this
 * job changed is this job's, and the rest is what the branch says.
 *
 * A file one side has taken away stays away: a card folded into another
 * (fold-pieces.mjs) is not brought back by a job that gave it a quote.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* Three versions of one value, as one. A list is one value: the ballots of a
   vote were read together, and half of one reading with half of another would
   be neither. */
export function merged(before, branch, job) {
  if (!plain(before) || !plain(branch) || !plain(job)) return same(before, job) ? branch : job;
  const out = {};
  // In the branch's order, and what this job added where this job put it.
  const names = Object.keys(branch);
  Object.keys(job).forEach(function (name, index, all) {
    if (names.includes(name)) return;
    names.splice(index ? names.indexOf(all[index - 1]) + 1 : 0, 0, name);
  });
  names.forEach(function (name) {
    const value = merged(before[name], branch[name], job[name]);
    if (value !== undefined) out[name] = value;
  });
  return out;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
}

function version(stage, file) {
  try { return git('show', `:${stage}:${file}`); } catch (error) { return null; }
}

function main() {
  const files = [...new Set(readFileSync(0, 'utf8').split('\n').filter(Boolean))];
  const how = { merged: 0, whole: 0, gone: 0 };
  files.forEach(function (file) {
    const [before, branch, job] = [1, 2, 3].map(function (stage) { return version(stage, file); });
    if (branch === null || job === null) {
      git('rm', '-q', '--', file);
      how.gone += 1;
      return;
    }
    // Written the way the records are, or a list that is built again after this.
    const shape = file.endsWith('.json') && [before, branch, job].every(function (text) {
      if (text === null) return false;
      try { return JSON.stringify(JSON.parse(text), null, 2) === text.replace(/\n$/, ''); } catch (error) { return false; }
    });
    if (shape) {
      const value = merged(JSON.parse(before), JSON.parse(branch), JSON.parse(job));
      writeFileSync(file, JSON.stringify(value, null, 2) + (job.endsWith('\n') ? '\n' : ''), 'utf8');
      how.merged += 1;
    } else {
      git('checkout', '--theirs', '--', file);
      how.whole += 1;
    }
    git('add', '--', file);
  });
  console.log(`${files.length} files changed on both sides: ${how.merged} settled field by field, ${how.whole} taken from this job, ${how.gone} stay removed.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
