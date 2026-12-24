/** Database side of the integrity signals (lib/integritySignals.ts). */

import { Types } from 'mongoose';

import { canUseDbProblem, DB_PROBLEM_ACCESS_FIELDS, toAccessProblem, type AccessUser } from '@/lib/access';
import { checkShareUnlock } from '@/lib/accessUtils';
import { scheduleState } from '@/lib/challengeSchedule';
import { studentCanAccessProblem } from '@/lib/challengeWorkspace';
import { integrityCounters, MAX_STORED_EVENTS, type IntegrityEvent, type IntegritySummary } from '@/lib/integritySignals';
import DbProblem from '@/models/dbProblem';
import IntegrityLog from '@/models/integrityLog';
import Problem from '@/models/problem';

const DUPLICATE_KEY = 11000;

type StudentUser = AccessUser & { role: 'student' };

/**
 * The challenge this student may log against, coding or database, or null.
 * The access rules are the ones Submit uses (lib/access.ts).
 */
export async function loggableProblem(problemId: string, user: StudentUser): Promise<{ _id: Types.ObjectId; open: boolean } | null> {
  if (!Types.ObjectId.isValid(problemId)) return null;
  const fields = `${DB_PROBLEM_ACCESS_FIELDS} opensAt closesAt`;
  const coding = await Problem.findById(problemId).select(fields).lean();
  if (coding) {
    if (!await studentCanAccessProblem(coding, user.userId.toString(), user.collegeId, user.emailVerified)) return null;
    return { _id: new Types.ObjectId(problemId), open: scheduleState(coding as Parameters<typeof scheduleState>[0]) === 'open' };
  }

  const database = await DbProblem.findById(problemId).select(fields).lean();
  if (!database) return null;
  const access = await canUseDbProblem(user, toAccessProblem(database), checkShareUnlock);
  return access.allowed ? { _id: new Types.ObjectId(problemId), open: scheduleState(database as Parameters<typeof scheduleState>[0]) === 'open' } : null;
}

/** Count one event and keep its time. The time is the server's. */
export async function recordIntegrityEvent(problemId: Types.ObjectId, studentId: string, type: IntegrityEvent, at = new Date()): Promise<void> {
  const write = () => IntegrityLog.updateOne(
    { problemId, studentId: new Types.ObjectId(studentId) },
    {
      $inc: integrityCounters(type),
      $set: { lastEventAt: at },
      $push: { events: { $each: [{ type, at }], $slice: -MAX_STORED_EVENTS } },
    },
    { upsert: true },
  );
  try {
    await write();
  } catch (error) {
    // Two first events at once: the other one created the row, so this one adds to it.
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) throw error;
    await write();
  }
}

/** The signals of these students on one challenge, by student id. One query, however many students. */
export async function integrityByStudent(problemId: unknown, studentIds: string[]): Promise<Map<string, IntegritySummary>> {
  const ids = studentIds.filter((id) => Types.ObjectId.isValid(id));
  if (ids.length === 0) return new Map();
  const rows = (await IntegrityLog.find({ problemId, studentId: { $in: ids } })
    .select('-_id studentId pasteCount largePasteCount focusLossCount lastEventAt')
    .lean()) as unknown as Array<IntegritySummary & { studentId: unknown }>;
  return new Map(rows.map(({ studentId, ...summary }) => [String(studentId), summary]));
}
