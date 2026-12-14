'use client';

/**
 * The printable transcript.
 *
 * Print-to-PDF rather than a generated file: every browser already renders a
 * page to PDF, and a PDF library would be a new dependency, a new attack
 * surface and a second layout to keep in step for something the platform does.
 * The print styles are the whole mechanism — screen furniture disappears and
 * the page becomes the document.
 *
 * A band, never an axis and never a number. A printed page outlives the context
 * it was printed in, and a raw score on paper becomes a figure somebody treats
 * as exact long after the 16-to-23-point spread that produced it is forgotten.
 */

import { useEffect, useState } from 'react';

interface Turn {
  speaker: string;
  name: string;
  text: string;
  at: string;
}

interface Printable {
  sessionId: string;
  title: string;
  startedAt: string;
  turns: Turn[];
  band: string | null;
  scored: boolean;
  advisory: boolean;
  note: string;
}

export default function PacmanTranscriptPage() {
  const [printable, setPrintable] = useState<Printable | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'none'>('loading');

  useEffect(() => {
    void (async () => {
      const response = await fetch('/api/pacman/transcript');
      if (!response.ok) {
        setState('none');
        return;
      }
      const body = await response.json();
      if (!body.printable) {
        setState('none');
        return;
      }
      setPrintable(body.printable);
      setState('ready');
    })();
  }, []);

  if (state === 'loading') return <main className="p-6"><p>Loading.</p></main>;
  if (state === 'none' || !printable) {
    return (
      <main className="p-6">
        <h1 className="text-2xl font-semibold">No transcript</h1>
        <p className="mt-2 text-muted-foreground">There is no debate round on this account yet.</p>
      </main>
    );
  }

  return (
    <main className="p-6 max-w-3xl mx-auto">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          main { max-width: none; padding: 0; }
          li { break-inside: avoid; page-break-inside: avoid; }
          h1 { font-size: 18pt; }
        }
      `}</style>

      <div className="no-print mb-6 flex gap-3 items-center">
        <button
          type="button"
          onClick={() => window.print()}
          data-testid="pacman-print"
          className="px-4 py-2 rounded bg-primary text-primary-foreground"
        >
          Save as PDF
        </button>
        <span className="text-sm text-muted-foreground">
          Your browser&apos;s print dialog has a &quot;Save as PDF&quot; destination.
        </span>
      </div>

      <h1 className="text-2xl font-semibold">{printable.title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Debate round
        {printable.startedAt ? ` · ${new Date(printable.startedAt).toLocaleString()}` : null}
      </p>

      {printable.scored && printable.band ? (
        <div className="mt-4 border border-border rounded p-3">
          <p className="text-sm font-medium">How the discussion went</p>
          <p className="mt-1 text-xl" data-testid="pacman-print-band">{printable.band}</p>
          <p className="mt-2 text-sm">{printable.note}</p>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">This round has no notes.</p>
      )}

      <ol className="mt-6 space-y-4">
        {printable.turns.map((turn, index) => (
          <li key={`${turn.at}-${index}`}>
            <p className="text-sm font-medium">{turn.name}</p>
            <p className="mt-1 whitespace-pre-wrap">{turn.text}</p>
          </li>
        ))}
      </ol>
    </main>
  );
}
