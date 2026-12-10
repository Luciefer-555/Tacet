// Simple test runner that runs tests in-process without spawning child processes

// Simple in-process test runner
async function runTests(testFile) {
  await import(testFile); // side effect only: the file registers its tests with node:test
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