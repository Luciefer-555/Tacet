import DbProblem from '@/models/dbProblem';
import DbSubmission from '@/models/dbSubmission';
import Problem from '@/models/problem';
import Submission from '@/models/submission';
import type { AccessUser } from '@/lib/access';
import { challengeState } from '@/lib/challengeSchedule';
import { answerKindOf } from '@/lib/problemTemplates';
import { ownedProblemFilter } from '@/lib/scope';

/** The challenges a company or a mentor owns, coding and database together, newest first, one page at a time. */

const LISTED_FIELDS = [
  'title', 'description', 'difficulty', 'status', 'visibility', 'sourceUrl', 'sourceLicence', 'opensAt', 'closesAt', 'createdAt',
  'problemFormat', 'gradingMode', 'language', 'dbType', 'templateKind',
];

interface ListedRow {
  _id: { toString(): string };
  isDbProblem: boolean;
  title: string;
  description?: string;
  difficulty?: string;
  status?: string;
  visibility?: string;
  sourceUrl?: string | null;
  sourceLicence?: string | null;
  opensAt?: Date | null;
  closesAt?: Date | null;
  createdAt?: Date;
  problemFormat?: string;
  gradingMode?: string;
  language?: string;
  dbType?: 'sql' | 'mongodb';
  templateKind?: string;
}

export async function listOwnedChallenges(
  user: Pick<AccessUser, 'userId' | 'role' | 'collegeId' | 'companyId'>, page: number, pageSize: number,
) {
  const owned = ownedProblemFilter(user);
  if (!owned) return { problems: [], page, pageSize, total: 0, hasMore: false };

  const skip = (page - 1) * pageSize;
  const newestFirst = { createdAt: -1, _id: -1 } as const;
  // Neither collection can hold more of this page than its own newest `skip + pageSize`.
  const rowsOf = (isDbProblem: boolean) => [
    { $match: owned },
    { $sort: newestFirst },
    { $limit: skip + pageSize },
    { $project: { ...Object.fromEntries(LISTED_FIELDS.map((field) => [field, 1])), isDbProblem: { $literal: isDbProblem } } },
  ];
  const [rows, codingTotal, databaseTotal] = await Promise.all([
    Problem.aggregate<ListedRow>([
      ...rowsOf(false),
      { $unionWith: { coll: DbProblem.collection.name, pipeline: rowsOf(true) } },
      { $sort: newestFirst },
      { $skip: skip },
      { $limit: pageSize },
    ]),
    Problem.countDocuments(owned),
    DbProblem.countDocuments(owned),
  ]);

  // Aggregation does not cast types: match on the stored ids, not on strings.
  const idsOf = (isDbProblem: boolean) => rows.filter((row) => row.isDbProblem === isDbProblem).map((row) => row._id);
  const countsFor = (isDbProblem: boolean) => [
    { $match: { problemId: { $in: idsOf(isDbProblem) } } },
    { $group: { _id: '$problemId', count: { $sum: 1 } } },
  ];
  const counted = await Promise.all([
    Submission.aggregate<{ _id: unknown; count: number }>(countsFor(false)),
    DbSubmission.aggregate<{ _id: unknown; count: number }>(countsFor(true)),
  ]);
  const counts = new Map(counted.flat().map((row) => [String(row._id), row.count]));

  const total = codingTotal + databaseTotal;
  return {
    problems: rows.map((row) => ({
      id: String(row._id),
      title: row.title,
      description: row.description,
      format: row.isDbProblem ? (row.dbType === 'sql' ? 'sql' : 'mongodb') : row.problemFormat || 'open_ended',
      // Set for the challenges students answer instead of running code (D-77).
      answerKind: answerKindOf(row),
      gradingMode: row.isDbProblem ? null : row.gradingMode || (row.problemFormat === 'coding' ? 'stdin_stdout' : null),
      language: (row.isDbProblem ? row.dbType : row.language) || null,
      difficulty: row.difficulty || 'Medium',
      status: row.status || 'open',
      state: challengeState(row),
      visibility: row.visibility || 'restricted',
      sourceUrl: row.sourceUrl || null,
      sourceLicence: row.sourceLicence || null,
      submissionCount: counts.get(String(row._id)) ?? 0,
      isDbProblem: row.isDbProblem,
      createdAt: row.createdAt,
    })),
    page,
    pageSize,
    total,
    hasMore: skip + rows.length < total,
  };
}
