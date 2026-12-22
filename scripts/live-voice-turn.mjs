/**
 * One Pac-Man ghost turn, end to end: speech to text, ghost reply, text to speech.
 * Opt-in only. Nothing in CI or the unit suite runs it (it is not a .test.mjs).
 *
 *   node [--env-file=<file>]... --import ./scripts/register-loader.mjs \
 *        --experimental-strip-types scripts/live-voice-turn.mjs <mode>
 *
 * Modes:
 *   --failures                         offline, no provider is contacted, costs nothing
 *   --allow --stt-only --audio <file>  one real Gnani call through the app's own
 *                                      transcribeChunk; fails unless text comes back (paid)
 *   --allow --audio <file> [--runs N]  real calls to Gnani, NVIDIA NIM and ElevenLabs (paid)
 *
 * Speech to text always goes through the app's own `transcribeChunk`, so these
 * runs measure the request the app sends.
 *
 * endOfSpeechToAudioMs is the turn-taking machine's end-of-speech silence
 * (DEFAULT_TIMING.endpointSilenceMs) plus STT, ghost reply and TTS. It leaves out
 * the student reading the transcript and pressing Send, the app server, the
 * database, the network to the browser and browser playback.
 *
 * Needs, by name: GNANI_API_KEY (GNANI_API_KEY_1 is accepted here), NVIDIA_API_KEY,
 * ELEVENLABS_API_KEY_1 and/or ELEVENLABS_API_KEY_2. Never prints a key or a provider body.
 */
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { speakAsGhost } from '../lib/pacman/elevenlabs.ts';
import { startRound } from '../lib/pacman/engine.ts';
import { ghostReply } from '../lib/pacman/ghostReply.ts';
import { transcribeChunk } from '../lib/pacman/gnani.ts';
import { buildGhostMessages } from '../lib/pacman/prompt.ts';
import { routeToGhost } from '../lib/pacman/router.ts';
import { scenarioForCandidate } from '../lib/pacman/scenarios.ts';
import { DEFAULT_TIMING } from '../lib/pacman/turnTaking.ts';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

/** The default ghost configuration: shared model, reasoning off. */
const env = {
  ...process.env,
  PACMAN_ENABLED: 'true',
  PACMAN_KILL_SWITCH: '',
  PACMAN_GHOST_MODEL: '',
  PACMAN_GHOST_THINKING: 'off',
  GNANI_API_KEY: process.env.GNANI_API_KEY || process.env.GNANI_API_KEY_1,
};

const TYPED_ANSWER = 'I would rewrite the failing service, because patching it has not stopped the outages.';

function room() {
  const filled = scenarioForCandidate('live-check', 'outage-postmortem');
  return startRound({
    sessionId: 'live-check',
    scenario: { templateId: filled.templateId, title: filled.title, filled: filled.filled },
  });
}

function ghostFor(text, state) {
  const id = routeToGhost(text, state);
  const ghostId = id ?? 'tech';
  return { ghostId, messages: buildGhostMessages(ghostId, state, text, 'pushback').map(({ role, content }) => ({ role, content })) };
}

async function timed(work) {
  const started = performance.now();
  const value = await work();
  return { value, ms: Math.round(performance.now() - started) };
}

async function outcome(work) {
  try {
    return { value: await work() };
  } catch (error) {
    return { error };
  }
}

async function failures() {
  const fake = { ...env, GNANI_API_KEY: 'offline', NVIDIA_API_KEY: 'offline', ELEVENLABS_API_KEY_1: 'offline-1', ELEVENLABS_API_KEY_2: 'offline-2' };
  const state = room();
  const { ghostId, messages } = ghostFor(TYPED_ANSWER, state);
  const json = (body) => async () => ({ ok: true, status: 200, json: async () => body });
  const abort = async () => { throw new DOMException('aborted', 'AbortError'); };
  const status = (code) => async () => ({ ok: false, status: code, headers: { get: () => null } });

  const cases = [
    ['STT returns an empty transcript', () => transcribeChunk(new Uint8Array(8), { env: fake, fetchImpl: json({ transcript: '' }) })],
    ['STT times out', () => transcribeChunk(new Uint8Array(8), { env: fake, fetchImpl: abort })],
    ['STT returns 404', () => transcribeChunk(new Uint8Array(8), { env: fake, fetchImpl: status(404) })],
    ['STT returns 401', () => transcribeChunk(new Uint8Array(8), { env: fake, fetchImpl: status(401) })],
    ['STT returns 503', () => transcribeChunk(new Uint8Array(8), { env: fake, fetchImpl: status(503) })],
    ['Ghost returns empty twice', () => ghostReply(ghostId, messages, { env: fake, fetchImpl: json({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }) })],
    ['Ghost times out', () => ghostReply(ghostId, messages, { env: fake, fetchImpl: abort })],
    ['TTS returns 500 on both keys', () => speakAsGhost(ghostId, 'Line.', { env: fake, fetchImpl: status(500) })],
    ['TTS times out on both keys', () => speakAsGhost(ghostId, 'Line.', { env: fake, fetchImpl: abort })],
    ['TTS returns 429', () => speakAsGhost(ghostId, 'Line.', { env: fake, fetchImpl: status(429) })],
  ];

  for (const [name, work] of cases) {
    const { value, error } = await outcome(work);
    console.log(JSON.stringify({
      check: name,
      raised: error?.code ?? null,
      message: error?.message ?? null,
      reply: value?.text ?? null,
      fellBack: value?.fellBack ?? null,
    }));
  }
}

/** Seconds of audio in a PCM WAV, or null for another container. */
function wavSeconds(bytes) {
  const buffer = Buffer.from(bytes);
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') return null;
  const byteRate = buffer.readUInt32LE(28);
  const data = buffer.indexOf('data', 12, 'ascii');
  return data < 0 || byteRate === 0 ? null : +(buffer.readUInt32LE(data + 4) / byteRate).toFixed(2);
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

const hear = (audio) => transcribeChunk(audio, { env, contentType: 'audio/wav' });

/** One real transcription through the app's code. Exit code 1 unless it returns text. */
async function sttOnly(audio) {
  const heard = await outcome(() => timed(() => hear(audio)));
  const text = heard.value?.value;
  const ok = typeof text === 'string' && text.trim().length > 0;
  console.log(JSON.stringify({
    check: 'app STT returns text',
    pass: ok,
    sttMs: heard.value?.ms ?? null,
    heard: text ?? null,
    failed: heard.error?.code ?? null,
    upstreamStatus: heard.error?.upstreamStatus ?? null,
  }));
  if (!ok) process.exitCode = 1;
}

async function live() {
  const path = option('--audio');
  if (!path) throw new Error('--audio <file> is required for a live run.');
  if (args.includes('--stt-only')) {
    if (!env.GNANI_API_KEY) throw new Error('Missing environment variable(s): GNANI_API_KEY');
    await sttOnly(new Uint8Array(await readFile(path)));
    return;
  }
  const runs = Number(option('--runs') ?? 1);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw new Error('--runs must be 1 to 20.');
  const missing = ['GNANI_API_KEY', 'NVIDIA_API_KEY'].filter((name) => !env[name]);
  if (!env.ELEVENLABS_API_KEY_1 && !env.ELEVENLABS_API_KEY_2) missing.push('ELEVENLABS_API_KEY_1');
  if (missing.length) throw new Error(`Missing environment variable(s): ${missing.join(', ')}`);

  const audio = new Uint8Array(await readFile(path));
  const state = room();
  const rows = [];

  for (let run = 1; run <= runs; run += 1) {
    const row = { run };
    try {
      const heard = await timed(() => hear(audio));
      row.sttMs = heard.ms;
      const { ghostId, messages } = ghostFor(heard.value, state);
      const said = await timed(() => ghostReply(ghostId, messages, { env }));
      Object.assign(row, { ghostMs: said.ms, ghostId, retried: said.value.retried, fellBack: said.value.fellBack });
      const spoken = await timed(() => speakAsGhost(ghostId, said.value.text, { env }));
      Object.assign(row, { ttsMs: spoken.ms, totalMs: row.sttMs + row.ghostMs + spoken.ms });
      row.endOfSpeechToAudioMs = DEFAULT_TIMING.endpointSilenceMs + row.totalMs;
      Object.assign(row, { ttsCharacters: said.value.text.length, audioBytes: spoken.value.byteLength, heard: heard.value, reply: said.value.text });
    } catch (error) {
      row.failed = error?.code ?? error?.name ?? 'Error';
      if (error?.upstreamStatus) row.upstreamStatus = error.upstreamStatus;
    }
    rows.push(row);
    console.log(JSON.stringify(row));
    if (run < runs) await sleep(2000);
  }

  const done = rows.filter((row) => !row.failed);
  const summary = { runs, completed: done.length, sttAudioSeconds: wavSeconds(audio), endpointSilenceMs: DEFAULT_TIMING.endpointSilenceMs };
  for (const key of ['sttMs', 'ghostMs', 'ttsMs', 'totalMs', 'endOfSpeechToAudioMs']) {
    if (done.length) summary[key] = { median: median(done.map((row) => row[key])), worst: Math.max(...done.map((row) => row[key])) };
  }
  summary.ttsCharacters = done.reduce((total, row) => total + row.ttsCharacters, 0);
  console.log(JSON.stringify({ summary }));
}

if (args.includes('--failures')) await failures();
else if (args.includes('--allow')) await live();
else {
  console.error('Pass --failures (free, offline) or --allow --audio <file> (paid, real providers).');
  process.exitCode = 2;
}
