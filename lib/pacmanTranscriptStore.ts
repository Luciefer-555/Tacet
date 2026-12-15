/**
 * Reading a stored round's transcript.
 *
 * Only the fields a transcript needs are selected. The hidden ones — the
 * concession reasons, the injection labels, the Judge's raw axes — are
 * `select: false` in the schema and are not asked for here either, so there
 * are two independent reasons they cannot reach a reader.
 */

import PacmanSession from '@/models/pacmanSession';

export interface StoredTranscript {
  readonly sessionId: string;
  readonly status: string;
  readonly scenario: { readonly title: string; readonly filled: Record<string, string> };
  readonly startedAt: string;
  readonly turns: ReadonlyArray<{ speaker: string; name: string; text: string; at: string }>;
}

interface TranscriptDocument {
  _id: unknown;
  status: string;
  scenario?: { title?: string; filled?: Record<string, string> };
  startedAt?: Date;
  turns?: Array<{ speaker: string; name: string; text: string; at: string }>;
}

function toTranscript(document: TranscriptDocument): StoredTranscript {
  return {
    sessionId: String(document._id),
    status: document.status,
    scenario: {
      title: document.scenario?.title ?? '',
      filled: document.scenario?.filled ?? {},
    },
    startedAt: document.startedAt ? new Date(document.startedAt).toISOString() : '',
    turns: (document.turns ?? []).map((turn) => ({
      speaker: turn.speaker,
      name: turn.name,
      text: turn.text,
      at: turn.at,
    })),
  };
}

/** The candidate's most recent round, or null. */
export async function latestTranscript(studentId: string): Promise<StoredTranscript | null> {
  const document = await PacmanSession
    .findOne({ studentId })
    .sort({ lastTurnAt: -1 })
    .select('status scenario startedAt turns')
    .lean<TranscriptDocument | null>();
  return document ? toTranscript(document) : null;
}

/**
 * One candidate's round for a reviewer. Takes the student's id from the server's
 * own row, never from a request: the reviewer surface has already established
 * that this submission is on a problem the viewer owns.
 */
export async function transcriptForStudent(studentId: string): Promise<StoredTranscript | null> {
  if (!/^[0-9a-f]{24}$/i.test(studentId)) return null;
  return latestTranscript(studentId);
}
