/**
 * Give uploaded answers named after a student a random name.
 *
 * Files uploaded before the names were random are called
 * `<student id>_<time>.<type>`. The app no longer shows those names to a
 * reviewer; this takes them out of the submission records as well. Run it on
 * the server that holds the uploads folder, from the repo root, with
 * MONGODB_URI set:
 *
 *   npm run answers:rename            # dry run: counts, writes nothing
 *   npm run answers:rename -- --apply # copies the files and updates the records
 *
 * Nothing is deleted. Each old file stays where it was, and no record points at
 * it any more, so nobody can open it through the app. A record whose file is
 * not on this server is left alone and counted. Running it again is a no-op.
 * The output holds counts and submission ids, never a file name.
 */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

import { ANSWER_URL_PREFIX, NAMES_A_STUDENT } from '../lib/uploadSecurity.ts';

export async function runRenameOldAnswerFiles({
  argv = process.argv, env = process.env, directory = path.join(process.cwd(), 'uploads', 'submissions'), log = console.log,
} = {}) {
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  const apply = argv.includes('--apply');

  const connection = await mongoose.createConnection(env.MONGODB_URI).asPromise();
  try {
    const submissions = connection.collection('submissions');
    log(`Database: ${connection.name}. ${apply ? 'Applying.' : 'Dry run: nothing will be written. Pass --apply to write.'}`);

    const result = { applied: apply, found: 0, renamed: 0, missing: 0 };
    const uploaded = submissions.find({ fileUrl: { $regex: `^${ANSWER_URL_PREFIX}` } }, { projection: { fileUrl: 1 } });
    for await (const { _id, fileUrl } of uploaded) {
      const oldName = fileUrl.slice(ANSWER_URL_PREFIX.length);
      if (!NAMES_A_STUDENT.test(oldName)) continue;
      result.found += 1;
      const source = path.join(directory, oldName);
      if (!(await access(source).then(() => true, () => false))) {
        result.missing += 1;
        log(`  submission ${_id}: its file is not in this uploads folder`);
        continue;
      }
      if (!apply) continue;

      const newName = randomUUID() + path.extname(oldName).toLowerCase();
      // The copy exists before the record points at it, so the answer can always be opened.
      await copyFile(source, path.join(directory, newName), constants.COPYFILE_EXCL);
      const { modifiedCount } = await submissions.updateOne({ _id, fileUrl }, { $set: { fileUrl: ANSWER_URL_PREFIX + newName } });
      if (modifiedCount === 1) result.renamed += 1;
      else log(`  submission ${_id}: it changed while this was running, so it was left alone`);
    }

    log(`${result.found} answers are named after a student; ${result.missing} of them have no file here; ${result.renamed} got a random name.`);
    return result;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { default: dotenv } = await import('dotenv');
  dotenv.config({ path: '.env.local' });
  runRenameOldAnswerFiles().catch((error) => {
    // The message of a file error holds the file's name, and with it a student id.
    console.error(error?.code ? `rename-old-answer-files stopped: ${error.code}.` : error instanceof Error ? error.message : 'rename-old-answer-files failed.');
    process.exitCode = 1;
  });
}
