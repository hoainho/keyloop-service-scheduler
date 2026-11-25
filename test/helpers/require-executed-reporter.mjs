// Fails the run when a selection executes zero tests (vitest otherwise exits 0
// for a `-t` filter that matches nothing).
export default class RequireExecutedReporter {
  onTestRunEnd(testModules) {
    let executed = 0;
    for (const mod of testModules) {
      for (const test of mod.children.allTests()) {
        const state = test.result().state;
        if (state === 'passed' || state === 'failed') executed += 1;
      }
    }
    if (executed === 0) {
      process.stderr.write(
        'require-executed-reporter: zero tests executed; selection matched nothing\n',
      );
      process.exitCode = 1;
    }
  }
}
