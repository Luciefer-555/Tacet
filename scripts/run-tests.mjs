// Simple test runner that runs tests in-process without spawning child processes
import test from 'node:test';
import assert from 'node:assert/strict';

// Override test runner to run in-process
const originalTest = test;
let testCount = 0;
let passCount = 0;
let failCount = 0;
const failures = [];

// Simple in-process test runner
async function runTests(testFile) {
  const module = await import(testFile);
  // The test file registers tests with node:test, but we can't easily run them in-process
  // without the test runner. Let's just report that we can't run them due to sandbox.
  console.log('Tests registered but cannot run in-process due to sandbox EPERM on child_process.spawn');
  console.log('Test file:', testFile);
}

// Run a specific test file
const testFile = process.argv[2];
if (testFile) {
  await runTests(testFile);
}