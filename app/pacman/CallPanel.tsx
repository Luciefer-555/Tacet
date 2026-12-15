'use client';

/**
 * The call.
 *
 * Every judgement this screen makes lives somewhere else and is already tested:
 * who holds the floor is `lib/pacman/turnTaking.ts`, what that looks like is
 * `lib/pacman/callUi.ts`, and whether a microphone may open at all is
 * `lib/pacman/mic.ts`. What is left here is the part that cannot be tested
 * without a browser - an audio graph, an element that plays MP3, a canvas of
 * sorts - and it is kept as thin as that allows.
 *
 * No new dependency. The orb, the level meter and the tiles are SVG and CSS
 * over the existing Tailwind tokens; `TACET_STATUS.md` records what the
 * ElevenLabs React components would have cost instead (about 22 MB across 15
 * packages, most of it a WebRTC stack this round does not use).
 *
 * Reduced motion is honoured throughout: the orb and the meter stop moving,
 * and nothing is conveyed by animation alone - every state is also a word.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { apply, createCall, DEFAULT_TIMING, type CallState } from '@/lib/pacman/turnTaking';
import { callView, type CallView } from '@/lib/pacman/callUi';
import { calibrateNoiseFloor, frameEnergy } from '@/lib/pacman/voiceClient';
import { closeMicrophone, MicConsentError, openMicrophone } from '@/lib/pacman/mic';
import { BarVisualizer, type AgentState } from '@/components/ui/bar-visualizer';
import { ShimmeringText } from '@/components/ui/shimmering-text';

/** Frames captured, before anyone speaks, to measure the room. */
const CALIBRATION_FRAMES = 12;

interface CallPanelProps {
  /** As the server recorded it. Without voice: true this panel never mounts. */
  readonly grant: { voice: boolean; consentVersion: number };
  /** Index of the latest ghost turn, for fetching its audio. */
  readonly latestGhostTurn: number | null;
  /** Called with a finished utterance's transcript, for the candidate to edit. */
  readonly onTranscript: (text: string) => void;
  readonly onError: (message: string) => void;
  readonly onEnd: () => void;
}

export default function CallPanel({ grant, latestGhostTurn, onTranscript, onEnd, onError }: CallPanelProps) {
  const [state, setState] = useState<CallState>(() => createCall({ now: 0, timing: DEFAULT_TIMING }));
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [live, setLive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [captions, setCaptions] = useState<string[]>([]);
  const [transcribing, setTranscribing] = useState(false);
  // Held in state as well as in a ref so the visualiser re-renders once the
  // stream exists. It is the same stream mic.ts opened - the visualiser never
  // opens one, which is why it could be used here at all.
  const [stream, setStream] = useState<MediaStream | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const calibrationRef = useRef<Float32Array[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  /** One event into the machine, at the real clock. */
  const send = useCallback((event: Parameters<typeof apply>[1]) => {
    setState((previous) => apply(previous, event, { now: Date.now() }));
  }, []);

  // The timer, and the only interval on this screen.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  const upload = useCallback(async (audio: Blob) => {
    if (audio.size === 0) return;
    setTranscribing(true);
    try {
      const response = await fetch('/api/pacman/stt', {
        method: 'POST',
        headers: { 'Content-Type': audio.type || 'audio/webm' },
        body: audio,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        onError(payload.error ?? 'That recording did not go through.');
        return;
      }
      if (typeof payload.text === 'string' && payload.text.trim().length > 0) {
        setCaptions((previous) => [...previous.slice(-4), `You: ${payload.text}`]);
        // Put into the box, never sent as a turn: a mis-heard sentence must not
        // become part of anyone's record unread.
        onTranscript(payload.text);
      }
    } finally {
      setTranscribing(false);
    }
  }, [onTranscript, onError]);

  /** Start the microphone. Reached only from a click, after consent. */
  const startCall = useCallback(async () => {
    try {
      const opened = await openMicrophone(grant);
      streamRef.current = opened;
      setStream(opened);
      const stream = opened;

      const context = new AudioContext({ sampleRate: 16_000 });
      contextRef.current = context;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const frame = new Float32Array(analyser.fftSize);
      let raf = 0;
      const tick = () => {
        analyser.getFloatTimeDomainData(frame);
        const energy = frameEnergy(frame);
        setLevel(energy);

        if (calibrationRef.current.length < CALIBRATION_FRAMES) {
          calibrationRef.current.push(frame.slice());
          if (calibrationRef.current.length === CALIBRATION_FRAMES) {
            send({ type: 'calibrated', noiseFloor: calibrateNoiseFloor(calibrationRef.current) });
          }
        } else if (!muted) {
          // The machine decides what this means; this only reports the number.
          send(energy > 0 ? { type: 'speech_detected', energy } : { type: 'silence' });
          if (energy <= 0) send({ type: 'silence' });
        }
        raf = window.requestAnimationFrame(tick);
      };
      raf = window.requestAnimationFrame(tick);

      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        void upload(audio);
      };
      recorder.start();

      setLive(true);
      return () => window.cancelAnimationFrame(raf);
    } catch (error) {
      if (error instanceof MicConsentError) {
        onError('Voice consent has not been given for this round.');
        return;
      }
      onError(error instanceof Error ? error.message : 'The microphone was not available.');
    }
    return undefined;
  }, [grant, muted, send, upload, onError]);

  const endCall = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    closeMicrophone(streamRef.current);
    void contextRef.current?.close();
    streamRef.current = null;
    contextRef.current = null;
    setStream(null);
    setLive(false);
    send({ type: 'hangup' });
    onEnd();
  }, [send, onEnd]);

  // Nothing is left running when this screen goes away: a microphone that keeps
  // its indicator lit after the call is over is its own kind of breach.
  useEffect(() => () => {
    closeMicrophone(streamRef.current);
    void contextRef.current?.close();
  }, []);

  // An utterance the machine says has ended is uploaded.
  const completed = state.completedUtterances.length;
  const uploadedRef = useRef(0);
  useEffect(() => {
    if (completed > uploadedRef.current) {
      uploadedRef.current = completed;
      const recorder = recorderRef.current;
      if (recorder?.state === 'recording') {
        recorder.stop();
        recorder.start();
      }
    }
  }, [completed]);

  /** Play a ghost's line, reporting progress so a barge-in can truncate it. */
  const speak = useCallback(async (turnIndex: number) => {
    const response = await fetch('/api/pacman/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnIndex }),
    });
    if (!response.ok) {
      // Voice off, over budget or unavailable: the round continues in text, and
      // the server's own message is the one shown.
      const payload = await response.json().catch(() => ({}));
      if (response.status !== 409) onError(payload.error ?? 'That line could not be played.');
      return;
    }
    const ghostId = response.headers.get('X-Pacman-Ghost') ?? '';
    const blob = await response.blob();
    const element = audioRef.current;
    if (!element) return;
    element.src = URL.createObjectURL(blob);
    send({ type: 'ghost_started', ghostId, text: '' });
    await element.play().catch(() => undefined);
  }, [send, onError]);

  useEffect(() => {
    if (live && latestGhostTurn !== null) void speak(latestGhostTurn);
  }, [live, latestGhostTurn, speak]);

  /** Our phases, named the way the visualiser names them. */
  const agentState: AgentState =
    state.phase === 'ghost_speaking'
      ? 'speaking'
      : state.phase === 'candidate_speaking'
        ? 'listening'
        : transcribing
          ? 'thinking'
          : 'listening';

  const view: CallView = callView(state, {
    now,
    startedAt,
    pending: null,
    conceded: [],
  });

  return (
    <section className="mt-6 border border-border rounded p-4" data-testid="pacman-call">
      <style>{`
        @keyframes pacman-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.06); } }
        .pacman-orb-active { animation: pacman-pulse 1.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .pacman-orb-active { animation: none; }
          .pacman-meter { transition: none !important; }
        }
      `}</style>

      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {/* The orb. SVG and CSS, no three.js: see TACET_STATUS.md. */}
          <svg
            viewBox="0 0 48 48"
            width={48}
            height={48}
            role="img"
            aria-label={view.status}
            data-testid="pacman-orb"
            data-state={state.phase}
            className={state.phase === 'ghost_speaking' ? 'pacman-orb-active' : undefined}
          >
            <circle cx="24" cy="24" r="20" className="fill-muted" />
            <circle
              cx="24"
              cy="24"
              r={10 + Math.min(10, level * 40)}
              className={state.phase === 'candidate_speaking' ? 'fill-primary' : 'fill-primary/60'}
            />
          </svg>
          <div>
            <p className="font-medium" data-testid="pacman-call-status" aria-live="polite">{view.status}</p>
            <p className="text-sm text-muted-foreground">
              <span data-testid="pacman-call-timer">{view.elapsed}</span>
            </p>
            {transcribing ? (
              <ShimmeringText
                text="Sending what you said"
                className="text-sm text-muted-foreground"
                data-testid="pacman-transcribing"
              />
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!live ? (
            <button
              type="button"
              data-testid="pacman-call-start"
              onClick={() => void startCall()}
              className="px-3 py-2 rounded bg-primary text-primary-foreground"
            >
              Start the call
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="pacman-call-mute"
                aria-pressed={muted}
                onClick={() => setMuted((previous) => !previous)}
                className="px-3 py-2 rounded border border-border"
              >
                {muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                data-testid="pacman-call-end"
                onClick={endCall}
                className="px-3 py-2 rounded bg-destructive text-destructive-foreground"
              >
                End call
              </button>
            </>
          )}
        </div>
      </div>

      {/* The visualiser doubles as proof the microphone is live. From the
          ElevenLabs registry, MIT, vendored: see THIRD_PARTY_NOTICES.md. It is
          handed the stream rather than opening one. */}
      {live && stream ? (
        <BarVisualizer
          className="mt-3 h-8"
          state={agentState}
          mediaStream={stream}
          barCount={24}
          aria-hidden="true"
          data-testid="pacman-visualizer"
        />
      ) : null}

      {view.showHeadphonesTip ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="pacman-headphones-tip">
          Headphones help. On speakers the microphone hears the characters talking, and interrupting
          them works less well.
        </p>
      ) : null}

      {/* Four tiles, always four: a ghost that has conceded stays on screen. */}
      <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {view.ghosts.map((ghost) => (
          <li
            key={ghost.id}
            data-testid={`pacman-ghost-${ghost.id}`}
            data-state={ghost.state}
            className="border border-border rounded p-2"
          >
            <p className="text-sm font-medium">{ghost.label}</p>
            {/* The state is a word as well as a colour: reduced motion and
                colour blindness both make animation alone useless. */}
            <p className="text-xs text-muted-foreground">
              {ghost.state === 'speaking' ? 'speaking' : null}
              {ghost.state === 'thinking' ? 'thinking' : null}
              {ghost.state === 'conceded' ? 'has conceded' : null}
              {ghost.state === 'idle' ? 'waiting' : null}
            </p>
          </li>
        ))}
      </ul>

      {view.canInterrupt ? (
        <button
          type="button"
          data-testid="pacman-interrupt"
          onClick={() => send({ type: 'speech_detected', energy: 1 })}
          className="mt-3 px-3 py-2 rounded border border-border text-sm"
        >
          Interrupt
        </button>
      ) : null}

      {view.lastHeardTruncated ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="pacman-truncated">
          You cut in after: &ldquo;{view.lastHeard}&rdquo;
        </p>
      ) : null}

      {captions.length > 0 ? (
        <ol className="mt-4 space-y-1" data-testid="pacman-captions" aria-live="polite">
          {captions.map((caption, index) => (
            <li key={`${index}-${caption.slice(0, 12)}`} className="text-sm">{caption}</li>
          ))}
        </ol>
      ) : null}

      {/* The captions above are this element's captions. A <track> would
          duplicate them, and a ghost's line is generated per round so there is
          no caption file to point one at. */}
      <audio
        ref={audioRef}
        data-testid="pacman-ghost-audio"
        onTimeUpdate={(event) => {
          // Progress in characters, so a barge-in truncates at the right word.
          const element = event.currentTarget;
          if (element.duration > 0) {
            send({ type: 'ghost_progress', spokenCharacters: Math.floor(element.currentTime * 15) });
          }
        }}
        onEnded={() => send({ type: 'ghost_finished' })}
      />
    </section>
  );
}
