import ProblemUnlock from '@/models/problemUnlock';

export async function getStudentProblemScope(studentId: string, collegeId?: string, emailVerified?: boolean) {
  const unlocks = await ProblemUnlock.find({ userId: studentId }).select('problemId shareCode').lean() as Array<{ problemId: unknown; shareCode?: string }>;
  const verified = emailVerified === true;
  const scopes: Record<string, unknown>[] = [];
  // Open (public practice) problems are visible only to verified students
  // Unverified students never see open problems in any list endpoint
  if (verified) {
    scopes.push({
      problemType: 'company',
      visibility: 'open',
    });
  }
  // Restricted company problems: visible only when collegeIds is non-empty AND includes student's college
  scopes.push({
    problemType: 'company',
    $or: [
      { visibility: { $exists: false } },
      { visibility: 'restricted' },
      { visibility: null },
    ],
    $and: [
      {
        $or: [
          ...(collegeId ? [{ collegeIds: collegeId }] : []),
        ],
      },
    ],
  });

  const currentShareUnlocks = unlocks.filter((unlock) => unlock.shareCode).map((unlock) => ({
    _id: unlock.problemId,
    shareCode: unlock.shareCode,
    postedByRole: 'mentor',
    ...(collegeId ? { collegeId } : { _id: { $exists: false } }),
    shareRevokedAt: null,
  }));
  if (currentShareUnlocks.length) scopes.push(...currentShareUnlocks);

  return {
    $or: scopes,
  };
}
