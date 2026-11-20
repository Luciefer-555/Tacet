import ClassMembership from '@/models/classMembership';

export async function getStudentProblemScope(studentId: string, collegeId?: string) {
  const classIds = await ClassMembership.find({ studentId, status: 'approved' }).distinct('classId');
  const scopes: Record<string, unknown>[] = [
    // Open (public practice) problems are visible to any student regardless of college
    // The email verification gate is enforced in the route handler
    {
      problemType: 'company',
      visibility: 'open',
    },
    // Restricted company problems: visible only when college matches (or no college restriction set)
    {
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
    },
  ];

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
