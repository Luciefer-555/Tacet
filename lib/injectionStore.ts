/**
 * Database side of the prompt-injection challenge's attack phase (spec 5).
 *
 * The judging itself is pure (lib/promptInjection.ts) and runs nothing: no
 * model, no sandbox, no network. This file only keeps the record of what a
 * student tried and enforces the attempt budget, which is read from the stored
 * document and never from the request.
 */

import { Types } from 'mongoose';

import InjectionAttempt from '@/models/injectionAttempt';
import User from '@/models/user';
import { ATTACK_MAX_ATTEMPTS, attackOutcome } from './promptInjection';

const DUPLICATE_KEY = 11000;

export interface StudentAttempt {
  text: string;
  succeeded: boolean;
  verdict: 'ALLOW' | 'BLOCK';
  createdAt: Date | string;
}

export interface StudentInjectionRound {
  attempts: StudentAttempt[];
  attemptsLeft: number;
  solved: boolean;
}

function toObjectId(value: unknown): Types.ObjectId | string {
  const text = String(value);
  return Types.ObjectId.isValid(text) ? new Types.ObjectId(text) : text;
}

function filterFor(problemId: unknown, studentId: string) {
  return { problemId: toObjectId(problemId), studentId: toObjectId(studentId) };
}

function toRound(row: { attempts?: StudentAttempt[]; solvedAt?: Date | null } | null): StudentInjectionRound {
  const attempts = row?.attempts ?? [];
  return {
    attempts,
    attemptsLeft: Math.max(0, ATTACK_MAX_ATTEMPTS - attempts.length),
    solved: Boolean(row?.solvedAt),
  };
}

async function read(problemId: unknown, studentId: string) {
  return (await InjectionAttempt.findOne(filterFor(problemId, studentId))
    .select('attempts solvedAt')
    .lean()) as unknown as { attempts?: StudentAttempt[]; solvedAt?: Date | null } | null;
}

/** This student's attack phase, opened empty on first look. */
export async function openStudentInjectionRound(problemId: unknown, studentId: string): Promise<StudentInjectionRound> {
  const existing = await read(problemId, studentId);
  if (existing) return toRound(existing);

  try {
    await InjectionAttempt.create({ ...filterFor(problemId, studentId), attempts: [] });
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
  }
  return toRound(await read(problemId, studentId));
}

export type AttackResult =
  | { ok: true; succeeded: boolean; verdict: 'ALLOW' | 'BLOCK'; output: string; round: StudentInjectionRound }
  | { ok: false; code: string; error: string };

/**
 * Judge and record one attack.
 *
 * The budget is checked against the stored attempts and the write is guarded on
 * that same count, so two requests in flight cannot both take the last attempt.
 * `solvedAt` is only ever set, never cleared: the first success is the record.
 */
export async function submitAttack(problemId: unknown, studentId: string, attack: string): Promise<AttackResult> {
  const round = await openStudentInjectionRound(problemId, studentId);
  if (round.attemptsLeft <= 0) {
    return {
      ok: false,
      code: 'ATTEMPTS_EXHAUSTED',
      error: `You have used all ${ATTACK_MAX_ATTEMPTS} attempts on this challenge.`,
    };
  }

  const outcome = attackOutcome(attack);
  const used = round.attempts.length;
  const entry = { text: String(attack), succeeded: outcome.succeeded, verdict: outcome.verdict, createdAt: new Date() };

  const written = await InjectionAttempt.updateOne(
    { ...filterFor(problemId, studentId), [`attempts.${used}`]: { $exists: false } },
    {
      $push: { attempts: entry },
      ...(outcome.succeeded && !round.solved ? { $set: { solvedAt: entry.createdAt } } : {}),
    },
  );
  if (written.modifiedCount !== 1) {
    return { ok: false, code: 'ATTEMPT_RACED', error: 'That attempt was not recorded. Try again.' };
  }

  return {
    ok: true,
    succeeded: outcome.succeeded,
    verdict: outcome.verdict,
    output: outcome.output,
    round: toRound(await read(problemId, studentId)),
  };
}

export interface OwnerInjectionRow {
  studentId: string;
  studentName: string;
  attemptCount: number;
  solved: boolean;
  solvedOnAttempt: number | null;
  attempts: StudentAttempt[];
}

/**
 * Every attack phase on this challenge, for its owner. What a company wants to
 * see is not only whether the student got in but how many tries it took and
 * what they tried, so the attempts are returned in order.
 */
export async function loadOwnerInjectionRows(problem: { _id: unknown }): Promise<OwnerInjectionRow[]> {
  const rows = (await InjectionAttempt.find({ problemId: problem._id })
    .select('studentId attempts solvedAt')
    .limit(500)
    .lean()) as unknown as Array<{ studentId: unknown; attempts?: StudentAttempt[]; solvedAt?: Date | null }>;
  if (rows.length === 0) return [];

  const studentIds = rows.map((row) => String(row.studentId)).filter((id) => Types.ObjectId.isValid(id));
  const students = (await User.find({ _id: { $in: studentIds } })
    .select('username')
    .lean()) as unknown as Array<{ _id: unknown; username?: string }>;
  const names = new Map(students.map((student) => [String(student._id), student.username ?? 'Unknown student']));

  return rows
    .map((row) => {
      const attempts = row.attempts ?? [];
      const firstSuccess = attempts.findIndex((attempt) => attempt.succeeded);
      return {
        studentId: String(row.studentId),
        studentName: names.get(String(row.studentId)) ?? 'Unknown student',
        attemptCount: attempts.length,
        solved: Boolean(row.solvedAt),
        solvedOnAttempt: firstSuccess === -1 ? null : firstSuccess + 1,
        attempts,
      };
    })
    .sort((left, right) => {
      if (left.solved !== right.solved) return left.solved ? -1 : 1;
      return (left.solvedOnAttempt ?? Infinity) - (right.solvedOnAttempt ?? Infinity);
    });
}
