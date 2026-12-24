/**
 * Integrity signals from the code editor: pastes, large pastes and leaving the
 * page. Counts and times only, never what was pasted.
 *
 * They are a note for the company to read next to a submission. Nothing here
 * blocks a student, and nothing that grades or ranks may read them
 * (scripts/integrity.test.mjs fails if something does). Pure: safe to import
 * from a client component.
 */

import { z } from 'zod';

/** A paste of this many characters or more is counted as a large one. About five lines of code. */
export const LARGE_PASTE_CHARS = 200;

/** Most event times stored per student per challenge. The counts keep counting. */
export const MAX_STORED_EVENTS = 200;

export const INTEGRITY_EVENTS = ['paste', 'large_paste', 'focus_loss'] as const;
export type IntegrityEvent = (typeof INTEGRITY_EVENTS)[number];

/** What the editor may send. Strict, so pasted text or a client-made time is refused. */
export const integrityEventSchema = z.object({ type: z.enum(INTEGRITY_EVENTS) }).strict();

export interface IntegrityCounts {
  pasteCount?: number;
  largePasteCount?: number;
  focusLossCount?: number;
}

export interface IntegritySummary extends IntegrityCounts {
  lastEventAt?: Date | string | null;
}

export function pasteEventType(length: number): IntegrityEvent {
  return length >= LARGE_PASTE_CHARS ? 'large_paste' : 'paste';
}

/** The counters one event adds to. A large paste is also a paste. */
export function integrityCounters(type: IntegrityEvent): IntegrityCounts {
  if (type === 'focus_loss') return { focusLossCount: 1 };
  return type === 'large_paste' ? { pasteCount: 1, largePasteCount: 1 } : { pasteCount: 1 };
}

/**
 * Turns browser signals into departures. Switching tabs hides the page and also
 * takes the focus from the window, and that is one departure, not two.
 */
export function createFocusTracker() {
  let away = false;
  return {
    /** True the first time the student leaves, false until they have returned. */
    left(): boolean {
      if (away) return false;
      away = true;
      return true;
    },
    returned(): void {
      away = false;
    },
  };
}

const times = (count: number) => `${count} ${count === 1 ? 'time' : 'times'}`;

/** The company's note, in plain words. */
export function integrityNote(summary: IntegrityCounts | null | undefined): string {
  const pastes = summary?.pasteCount ?? 0;
  const large = summary?.largePasteCount ?? 0;
  const departures = summary?.focusLossCount ?? 0;
  if (!pastes && !departures) return 'No pastes and no time away from the page were recorded.';
  return `Pasted ${times(pastes)}${large ? ` (${large} large)` : ''}. Left the page ${times(departures)}.`;
}
