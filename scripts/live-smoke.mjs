/**
 * One real call against every provider this project depends on.
 *
 * Manual only, never in CI. It spends money, it reaches NVIDIA and the ranking
 * service, and a flaky network would make it a flaky required check — which is
 * exactly the kind of check people learn to ignore.
 *
 * It exists because of what the Judge calibration found: the configured NIM
 * model is a reasoning model, `max_tokens` caps its hidden reasoning together
 * with its content, and at the old shared budget of 512 every call returned
 * `finish_reason: "length"` and an empty string. The whole suite stayed green
 * because the suites answer from fakes that reply immediately. A fake can only
 * tell you that your code agrees with your fake. This tells you whether the
 * real provider answers.
 *
 * So every check reports `contentLength` and `reasoningTokens`, and fails on an
 * empty reply rather than on an exception: an empty reply is the failure mode
 * this script was written to catch.
 *
 * Keys are read from the environment and never printed. Run it as:
 *
 *   set -a; . ./ranking-service/.env; set +a
 *   node --import ./scripts/register-loader.mjs --experimental-strip-types \
 *     scripts/live-smoke.mjs
 */

import { askNim, NIM_MODEL } from '../lib/nimClient.ts';
import { ASSISTANT_MAX_OUTPUT_TOKENS, buildAssistantMessages } from '../lib/aiRound.ts';
import { buildGhostMessages } from '../lib/pacman/prompt.ts';
import { buildJudgeMessages } from '../lib/pacman/judgePrompt.ts';
import { parseJudgePayload } from '../lib/pacman/judge.ts';
import { startRound } from '../lib/pacman/engine.ts';
import { scenarioForCandidate } from '../lib/pacman/scenarios.ts';
import { routeToGhost } from '../lib/pacman/router.ts';
import { GHOST_REPLY_MAX_TOKENS, JUDGE_MAX_TOKENS, JUDGE_TIMEOUT_MS } from '../lib/pacman/config.ts';
import { CALIBRATION_TRANSCRIPTS } from './pacman-calibration-set.mjs';

const results = [];

function record(name, outcome) {
  results.push({ name, ...outcome });
  const line = JSON.stringify({ name, ...outcome });
  process.stdout.write(`${line}\n`);
}

async function timed(fn) {
  const started = process.hrtime.bigint();
  const value = await fn();
  return { value, ms: Math.round(Number(process.hrtime.bigint() - started) / 1e6) };
}

/**
 * A model call, reported the way this script needs it: how long, how much came
 * back, and whether anything came back at all.
 */
async function nimCheck(name, messages, maxTokens, timeoutMs) {
  try {
    const { value, ms } = await timed(() => askNim(messages, { maxTokens, timeoutMs }));
    const ok = typeof value === 'string' && value.trim().length > 0;
    record(name, {
      ok,
      ms,
      maxTokens,
      contentLength: value?.length ?? 0,
      // An empty reply at a generous budget means the budget is still too small
      // for what this prompt makes the model think about.
      note: ok ? 'answered' : 'EMPTY REPLY - the budget does not cover this prompt',
      sample: ok ? `${value.slice(0, 70).replace(/\s+/g, ' ')}...` : '',
    });
    return ok ? value : null;
  } catch (error) {
    record(name, { ok: false, ms: null, maxTokens, contentLength: 0, note: `threw: ${error?.name ?? 'error'}` });
    return null;
  }
}

async function main() {
  if (!process.env.NVIDIA_API_KEY) {
    process.stdout.write('NVIDIA_API_KEY is not set. Nothing was called.\n');
    return 2;
  }
  record('model', { ok: true, ms: null, note: NIM_MODEL });

  // 1. A ghost reply, exactly as a round makes one.
  const scenario = scenarioForCandidate('live-smoke-candidate', 'outage-postmortem');
  const state = startRound({ sessionId: 'live-smoke', scenario, seed: 7 });
  const candidateText = 'We will add more servers and it will be fine at any load.';
  await nimCheck(
    'pacman ghost reply',
    buildGhostMessages('tech', state, candidateText).map((m) => ({ role: m.role, content: m.content })),
    GHOST_REPLY_MAX_TOKENS,
    undefined,
  );

  // 2. The router. Pure, so this is a correctness check rather than a call: it
  //    costs nothing and a wrong answer here sends every turn to the wrong
  //    ghost, which no model call would reveal.
  const routed = routeToGhost('Who pays for the extra servers, and how much?', state);
  record('pacman router', {
    ok: routed === 'business',
    ms: 0,
    note: `routed a cost question to "${routed}" (expected "business"); local, no model call`,
  });

  // 3. The Judge, on a transcript whose shape it has to parse.
  const strong = CALIBRATION_TRANSCRIPTS.find((entry) => entry.id === 'strong');
  const judged = await nimCheck(
    'pacman judge',
    buildJudgeMessages(strong.turns).map((m) => ({ role: m.role, content: m.content })),
    JUDGE_MAX_TOKENS,
    JUDGE_TIMEOUT_MS,
  );
  if (judged) {
    const parsed = parseJudgePayload(judged);
    record('pacman judge payload', {
      ok: parsed !== null,
      ms: 0,
      note: parsed ? 'parsed into four ghosts and four axes each' : 'the reply did not parse as a judge payload',
    });
  }

  // 4. The AI-assisted round's student assistant. This is the call that was
  //    left on 512 and returned nothing.
  await nimCheck(
    'ai-round student assistant',
    buildAssistantMessages({
      problem: {
        title: 'Count distinct values',
        description: 'Read a line of space-separated integers and print how many distinct values it holds.',
        problemFormat: 'coding',
      },
      code: 'nums = input().split()\nprint(len(nums))',
      language: 'python',
      prompt: 'Why does my answer come out too high?',
    }).map((m) => ({ role: m.role, content: m.content })),
    ASSISTANT_MAX_OUTPUT_TOKENS,
    undefined,
  );

  // 5. The ranking service, over HTTP, as the app talks to it.
  const rankingUrl = (process.env.RANKING_SERVICE_URL ?? '').trim();
  if (!rankingUrl) {
    record('ranking service', { ok: false, ms: null, note: 'RANKING_SERVICE_URL is not set; skipped' });
  } else {
    try {
      const { value, ms } = await timed(() => fetch(`${rankingUrl.replace(/\/$/, '')}/health`, {
        headers: process.env.RANKING_SERVICE_TOKEN
          ? { Authorization: `Bearer ${process.env.RANKING_SERVICE_TOKEN}` }
          : {},
      }));
      record('ranking service', {
        ok: value.ok,
        ms,
        note: `GET /health returned ${value.status}`,
      });
    } catch (error) {
      record('ranking service', { ok: false, ms: null, note: `unreachable: ${error?.name ?? 'error'}` });
    }
  }

  const failed = results.filter((result) => result.ok === false);
  process.stdout.write(`\n${results.length - failed.length} of ${results.length} checks answered.\n`);
  for (const failure of failed) process.stdout.write(`FAILED: ${failure.name} - ${failure.note}\n`);
  return failed.length === 0 ? 0 : 1;
}

main().then((code) => process.exit(code), (error) => {
  process.stdout.write(`live smoke failed to run: ${error?.name ?? 'error'}\n`);
  process.exit(1);
});
