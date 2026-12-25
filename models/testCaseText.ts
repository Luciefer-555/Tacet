/**
 * A test's input or expected output. It has to be there, and '' is a value: a
 * program may be given nothing to read, or be right to print nothing. Mongoose's
 * `required: true` refuses '', so the check is for absence only.
 */
export function testCaseText(field: 'input' | 'expectedOutput') {
  return { type: String, required: function (this: Record<string, unknown>) { return this[field] == null; } };
}
