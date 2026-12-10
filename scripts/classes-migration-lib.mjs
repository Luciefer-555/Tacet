const MIGRATION_VERSION = 1;
const SHARE_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

export function isMentorClassRecord(record) {
  return record?.postedByRole === 'mentor' &&
    (record.problemType === 'class_assignment' || record.classId != null);
}

export function planMentorClassMigration({ standard = [], database = [], generateCode }) {
  if (typeof generateCode !== 'function') throw new TypeError('generateCode is required');

  const records = [
    ...standard.map((record) => ({ collection: 'problems', record })),
    ...database.map((record) => ({ collection: 'dbproblems', record })),
  ];
  const targets = records.filter(({ record }) => isMentorClassRecord(record) && record.legacyClassMigrationVersion !== MIGRATION_VERSION);
  const targetKeys = new Set(targets.map(({ collection, record }) => `${collection}:${String(record._id)}`));
  const counts = new Map();
  for (const { record } of records) {
    const code = typeof record.shareCode === 'string' ? record.shareCode.toUpperCase() : '';
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }

  const reserved = new Set();
  for (const { record, collection } of records) {
    if (!targetKeys.has(`${collection}:${String(record._id)}`) && record.shareCode) reserved.add(record.shareCode.toUpperCase());
  }

  const planned = [];
  for (const target of targets) {
    const { record, collection } = target;
    let shareCode = typeof record.shareCode === 'string' ? record.shareCode.toUpperCase() : '';
    const existingCodeIsUnique = SHARE_CODE_PATTERN.test(shareCode) && counts.get(shareCode) === 1 && !reserved.has(shareCode);
    if (!existingCodeIsUnique) {
      shareCode = '';
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const candidate = String(generateCode()).toUpperCase();
        if (SHARE_CODE_PATTERN.test(candidate) && !reserved.has(candidate)) {
          shareCode = candidate;
          break;
        }
      }
      if (!shareCode) throw new Error('Unable to generate a unique share code after 100 attempts');
    }
    reserved.add(shareCode);
    planned.push({
      collection,
      id: record._id,
      update: {
        $set: {
          visibility: 'restricted',
          problemType: 'mentor_challenge',
          shareCode,
          legacyClassMigrationVersion: MIGRATION_VERSION,
        },
        $unset: { classId: '' },
      },
    });
  }
  return planned;
}

export const CLASS_MIGRATION_VERSION = MIGRATION_VERSION;
