import ClassMembership from '@/models/classMembership';

export async function getStudentProblemScope(studentId: string, collegeId?: string, emailVerified?: boolean) {
  const classIds = await ClassMembership.find({ studentId, status: 'approved' }).distinct('classId');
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
  // Restricted company problems: visible only when college matches (or no college restriction set)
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
          { collegeIds: { $exists: false } },
          { collegeIds: { $size: 0 } },
          ...(collegeId ? [{ collegeIds: collegeId }] : []),
        ],
      },
    ],
  });

  if (collegeId) {
    scopes.push({
      problemType: 'class_assignment',
      collegeId,
      classId: { $in: classIds },
    });
  }

  return {
    $or: scopes,
  };
}
