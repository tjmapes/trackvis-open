#!/usr/bin/env node
//
// Synthesize the demo loop used for template previews and the test fixture.
//
// The audio is generated from a math expression (no samples, no recordings), so
// it belongs to this project and ships under its license. Re-run to regenerate:
//
//   node scripts/generate-demo-audio.mjs
//
// 120 BPM, 30 s: a decaying sine kick on every beat, a noise hat on the
// off-beats, and a slowly swelling chord pad that changes every two bars, so
// audio-reactive waveforms have real dynamics to show.

import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SECONDS = 30;

// Phase restarts at each beat (local time b), so the pitch sweep starts at zero
// crossing instead of clicking — a click makes the MP3 encoder overshoot.
const b = 'mod(t,0.5)';
const kick = `sin(2*PI*(50*${b}+3*(1-exp(-30*${b}))))*exp(-9*${b})*0.9`;
const hat = '(random(0)*2-1)*exp(-55*mod(t+0.25,0.5))*0.18';
// Root alternates A (220) / F (174.61) every 4 s; a major/minor-ish triad on top.
const root = '(if(lt(mod(t,8),4),220,174.61))';
const pad = `(sin(2*PI*${root}*t)+sin(2*PI*${root}*1.2*t)+sin(2*PI*${root}*1.5*t))*0.07*(0.55+0.45*sin(2*PI*t/8))`;
const expr = `0.6*((${kick})+(${hat})+(${pad}))`; // headroom: the sum peaks above 1

const outputs = [
  join(ROOT, 'public', 'templates', 'assets', 'demo-loop.mp3'),
  join(ROOT, 'tests', 'fixtures', 'test-audio.mp3'),
];

for (const out of outputs) {
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}|${expr}':s=44100:d=${SECONDS}`,
    '-map_metadata', '-1',
    '-c:a', 'libmp3lame', '-b:a', '128k',
    out,
  ]);
  console.log(`wrote ${out}`);
}
