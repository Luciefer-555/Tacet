import test from 'node:test';
import assert from 'node:assert/strict';

/** The plain fields of a new challenge, checked before anything runs or is written. */

const { problemFieldsError } = await import('../lib/problemSchemas.ts');
const draft = { title: 'Two sum', description: 'Add two numbers.', difficulty: 'Easy' };

test('what the posting forms send is accepted, with optional fields missing or null', () => {
  for (const change of [
    {}, { difficulty: undefined }, { difficulty: 'hard' }, { requiredSkills: [{ name: 'SQL', weight: 1 }] }, { requiredSkills: [] },
    { archetype: null, functionName: null, returnType: null, parameters: null, status: 'draft' },
    { functionName: 'add', returnType: 'int', parameters: [{ name: 'a', type: 'int' }], gradingMode: 'function_signature' },
  ]) {
    assert.equal(problemFieldsError({ ...draft, ...change }), null, JSON.stringify(change));
  }
});

test('a mistake is named in plain words, for every format of challenge', () => {
  for (const problemFormat of ['coding', 'open_ended']) {
    assert.equal(problemFieldsError({ ...draft, problemFormat, title: undefined }), 'Title is required.');
    assert.equal(problemFieldsError({ ...draft, problemFormat, title: ' ' }), 'Title is required.');
    assert.equal(problemFieldsError({ ...draft, problemFormat, description: null }), 'Description is required.');
  }
  assert.match(problemFieldsError({ ...draft, requiredSkills: [{ weight: 1 }] }), /required skill needs a name/);
  assert.match(problemFieldsError({ ...draft, parameters: [{ name: 'a' }] }), /parameter needs a name and a type/);
});

test('a body that is not an object is refused, not thrown on', () => {
  for (const body of [null, undefined, 7, 'text', []]) assert.equal(typeof problemFieldsError(body), 'string');
});
