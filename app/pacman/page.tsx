'use client';

/**
 * "Let's Play Pac-Man", the text round.
 *
 * Functional only: no polish, existing Tailwind tokens, no new dependency. The
 * page is a thin client over the API, and deliberately holds no rule of its
 * own — the consent gate, the one-round-at-a-time rule, the caps and the end of
 * the round are all decided by the server and reported here. A UI that
 * re-implemented any of them would be a second place for them to drift, and the
 * one in the browser is the one an attacker controls.
 *
 * It renders only what `candidateRoundView` returns, so there is nothing on
 * this page that a hidden brief could reach even if one were added upstream.
 */

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';

/**
 * Loaded only when a round is actually on screen. The panel reaches for an
 * AudioContext and a MediaRecorder, and a candidate doing the round in text
 * should not download either. If the orb ever becomes the real ElevenLabs one,
 * this is also where `three.js` would stay confined to this route.
 */
const CallPanel = dynamic(() => import('./CallPanel'), { ssr: false });

interface ConsentItem {
  id: string;
  text: string;
  required: boolean;
  defaultOn: boolean;
}

interface Provider {
  name: string;
  purpose: string;
  dataSent: string;
  phase: string;
}

interface Turn {
  speaker: string;
  name: string;
  text: string;
  at: string;
}

interface JudgeView {
  scored: boolean;
  band: string | null;
  advisory: boolean;
  affectsCorrectness: boolean;
  note: string;
}

interface Round {
  sessionId: string;
  status: 'active' | 'ended';
  ended: boolean;
  scenario: { title: string; filled: Record<string, string> };
  turns: Turn[];
}

type Screen = 'loading' | 'unavailable' | 'consent' | 'ready' | 'round';

/** The index of the last turn a ghost took, which is the line to play. */
function latestGhostTurn(turns: readonly Turn[]): number | null {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index].speaker !== 'candidate') return index;
  }
  return null;
}

export default function PacmanPage() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [items, setItems] = useState<ConsentItem[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [round, setRound] = useState<Round | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [judge, setJudge] = useState<JudgeView | null>(null);
  const [judgeWaiting, setJudgeWaiting] = useState(false);
  const [voiceGrant, setVoiceGrant] = useState<{ voice: boolean; consentVersion: number } | null>(null);
  const [voiceConfigured, setVoiceConfigured] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);

  const load = useCallback(async () => {
    const consentResponse = await fetch('/api/pacman/consent');
    if (consentResponse.status === 404) {
      setScreen('unavailable');
      return;
    }
    if (consentResponse.status === 401) {
      setError('Log in to play.');
      setScreen('unavailable');
      return;
    }
    const consent = await consentResponse.json();
    setItems(consent.items ?? []);
    setProviders(consent.providers ?? []);

    // Taken from the server's record of what was ticked, never from the
    // checkbox state in this component: the box is what was asked, the record
    // is what was agreed, and only the record may open a microphone.
    setVoiceGrant({
      voice: consent.given?.voice_processing === true,
      consentVersion: Number(consent.given?.version ?? 0),
    });
    setVoiceConfigured(consent.voiceConfigured === true);

    const agreed = consent.given?.model_processing === true && consent.given?.version === consent.version;
    if (!agreed) {
      setScreen('consent');
      return;
    }

    const sessionResponse = await fetch('/api/pacman/session');
    const session = sessionResponse.ok ? await sessionResponse.json() : { round: null };
    if (session.round) {
      setRound(session.round);
      setScreen('round');
    } else {
      setScreen('ready');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const askForNotes = useCallback(async () => {
    setJudgeWaiting(true);
    try {
      const existing = await fetch('/api/pacman/judge');
      const found = existing.ok ? await existing.json() : {};
      if (found.judge?.scored) {
        setJudge(found.judge);
        return;
      }
      // Scoring is a model call that takes most of a minute, which is why it is
      // not part of the turn that ended the round.
      const scored = await fetch('/api/pacman/judge', { method: 'POST' });
      const payload = await scored.json().catch(() => ({}));
      if (scored.ok && payload.judge) setJudge(payload.judge);
      else setJudge(null);
    } finally {
      setJudgeWaiting(false);
    }
  }, []);

  useEffect(() => {
    if (round?.ended && !judge && !judgeWaiting) void askForNotes();
  }, [round?.ended, judge, judgeWaiting, askForNotes]);

  async function agree() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/pacman/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model_processing: checked.model_processing === true,
          voice_processing: checked.voice_processing === true,
          recording: checked.recording === true,
        }),
      });
      if (!response.ok) {
        setError('That did not save. Try again.');
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/pacman/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The server's own message is the one shown: it knows which gate
        // refused, and the UI inventing a reason would be a guess.
        setError(payload.error ?? 'That did not work. Try again in a moment.');
        return;
      }
      setRound(payload.round);
      setScreen('round');
      setAnswer('');
    } finally {
      setBusy(false);
    }
  }

  if (screen === 'loading') return <main className="p-6"><p>Loading.</p></main>;

  if (screen === 'unavailable') {
    return (
      <main className="p-6">
        <h1 className="text-2xl font-semibold">Not available</h1>
        <p className="mt-2 text-muted-foreground">{error || 'This round is not switched on.'}</p>
      </main>
    );
  }

  if (screen === 'consent') {
    return (
      <main className="p-6 max-w-2xl">
        <h1 className="text-2xl font-semibold">Before you start</h1>
        <p className="mt-2 text-muted-foreground">
          This round is a conversation with four AI characters. Here is every outside service it uses
          and exactly what reaches each one.
        </p>

        <ul className="mt-4 space-y-3">
          {providers.map((provider) => (
            <li key={provider.name} className="border border-border rounded p-3">
              <p className="font-medium">{provider.name}</p>
              <p className="text-sm">{provider.purpose}</p>
              <p className="text-sm text-muted-foreground">Sent: {provider.dataSent}</p>
            </li>
          ))}
        </ul>

        <div className="mt-6 space-y-3">
          {items.map((item) => (
            <label key={item.id} className="flex gap-3 items-start">
              <input
                type="checkbox"
                data-testid={`consent-${item.id}`}
                checked={checked[item.id] === true}
                onChange={(event) => setChecked((previous) => ({ ...previous, [item.id]: event.target.checked }))}
                className="mt-1"
              />
              <span className="text-sm">
                {item.text}
                {item.required ? <strong> (required)</strong> : null}
              </span>
            </label>
          ))}
        </div>

        {error ? <p className="mt-4 text-destructive" role="alert">{error}</p> : null}

        <button
          type="button"
          onClick={agree}
          disabled={busy || checked.model_processing !== true}
          className="mt-6 px-4 py-2 rounded bg-primary text-primary-foreground disabled:opacity-50"
        >
          Agree and continue
        </button>
      </main>
    );
  }

  if (screen === 'ready') {
    return (
      <main className="p-6 max-w-2xl">
        <h1 className="text-2xl font-semibold">Let&apos;s Play Pac-Man</h1>
        <p className="mt-2 text-muted-foreground">
          Four characters will push on a position you take. One of them speaks each turn.
        </p>
        {error ? <p className="mt-4 text-destructive" role="alert">{error}</p> : null}
        <button
          type="button"
          data-testid="pacman-start"
          onClick={() => post({})}
          disabled={busy}
          className="mt-6 px-4 py-2 rounded bg-primary text-primary-foreground disabled:opacity-50"
        >
          Start a round
        </button>
      </main>
    );
  }

  return (
    <main className="p-6 max-w-3xl">
      <h1 className="text-2xl font-semibold" data-testid="pacman-scenario-title">
        {round?.scenario.title}
      </h1>

      {/* Voice is offered only when the candidate consented to it AND the
          server says the keys are configured. Either one missing and the round
          is a text round, with nothing on screen hinting otherwise. */}
      {!round?.ended && voiceGrant?.voice && voiceConfigured ? (
        <CallPanel
          grant={voiceGrant}
          latestGhostTurn={latestGhostTurn(round?.turns ?? [])}
          onTranscript={(text) => setAnswer((previous) => (previous ? `${previous} ${text}` : text))}
          onError={setError}
          onEnd={() => setError('')}
        />
      ) : null}

      <ol className="mt-6 space-y-4">
        {(round?.turns ?? []).map((turn, index) => (
          <li key={`${turn.at}-${index}`} data-testid="pacman-turn" className="border border-border rounded p-3">
            <p className="text-sm font-medium">{turn.name}</p>
            <p className="mt-1 whitespace-pre-wrap">{turn.text}</p>
          </li>
        ))}
      </ol>

      {error ? <p className="mt-4 text-destructive" role="alert">{error}</p> : null}

      {round?.ended ? (
        <div className="mt-6" data-testid="pacman-ended">
          <p>That is the end of the round. Your answers have been recorded.</p>

          {judgeWaiting ? (
            <p className="mt-3 text-muted-foreground" data-testid="pacman-judge-waiting">
              Writing the notes on this round. This takes a moment.
            </p>
          ) : null}

          {judge?.scored && judge.band ? (
            <div className="mt-4 border border-border rounded p-3">
              <p className="text-sm font-medium">How the discussion went</p>
              <p className="mt-1 text-2xl" data-testid="pacman-judge-band">{judge.band}</p>
              <p className="mt-2 text-sm text-muted-foreground" data-testid="pacman-judge-note">{judge.note}</p>
            </div>
          ) : null}

          {!judgeWaiting && !judge?.scored ? (
            <p className="mt-3 text-muted-foreground" data-testid="pacman-judge-none">
              No notes for this round. That does not affect anything you have submitted.
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              data-testid="pacman-transcript-toggle"
              onClick={() => setShowTranscript((previous) => !previous)}
              className="px-3 py-2 rounded border border-border text-sm"
            >
              {showTranscript ? 'Hide the transcript' : 'Read the transcript'}
            </button>
            <a
              href="/pacman/transcript"
              data-testid="pacman-transcript-print"
              className="px-3 py-2 rounded border border-border text-sm"
            >
              Save it as a PDF
            </a>
          </div>

          {showTranscript ? (
            <ol className="mt-4 space-y-3" data-testid="pacman-transcript-panel">
              {(round?.turns ?? []).map((turn, index) => (
                <li key={`t-${turn.at}-${index}`} className="border border-border rounded p-3">
                  <p className="text-sm font-medium">{turn.name}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{turn.text}</p>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : (
        <form
          className="mt-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (answer.trim().length > 0) void post({ text: answer.trim() });
          }}
        >
          <label htmlFor="pacman-answer" className="block text-sm font-medium">
            Your answer
          </label>
          <textarea
            id="pacman-answer"
            data-testid="pacman-answer"
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            rows={4}
            maxLength={4000}
            className="mt-1 w-full border border-border rounded p-2"
          />
          <button
            type="submit"
            disabled={busy || answer.trim().length === 0}
            className="mt-3 px-4 py-2 rounded bg-primary text-primary-foreground disabled:opacity-50"
          >
            Send
          </button>
        </form>
      )}
    </main>
  );
}
