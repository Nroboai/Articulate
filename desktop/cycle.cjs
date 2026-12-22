// Local quality gate. A failed gate becomes a focused next task for the lead.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
process.chdir(__dirname);
const gates = [
    ['Type check', 'node_modules/typescript/bin/tsc', '--noEmit'],
    ['Audio, metrics, bundle and storage', 'node_modules/vitest/vitest.mjs', 'run', '--exclude', 'server.test.cjs'],
    ['Speech pipeline and Electron protocol', '--test', 'speechPipeline.check.cjs'],
    ['File-backed SQLite store', '--test', 'sqlite-store/sqliteStore.check.cjs'],
    ['Offline speech service', '--test', 'server.test.cjs'],
    ['Two-stage speech benchmark', 'speech-benchmark.cjs'],
    ['Production bundle', 'node_modules/vite/bin/vite.js', 'build'],
    ['Practice, retry and library', 'ui-check.cjs'],
    ['Video, pose and denied access', 'ui-check.cjs', '--video'],
    ['Multi-take, setup and edited sample', 'retry-check.cjs'],
    ['Delayed save draft safety', 'retry-check.cjs', '--slow-save'],
    ['Delayed delete draft safety', 'retry-check.cjs', '--slow-delete']
];
const results = [];
const date = new Date().toISOString();
const output = path.resolve('..', 'docs', 'reports', 'NEXT.md');
function write(next) {
    fs.writeFileSync(output, ['# Articulate development checkpoint', '', 'Started ' + date, '', ...results, '', '## Next prompt for GPT-6.3 Astra', '', next, '', 'Use WORKFLOW.md for ownership and timing. Reproduce the issue before editing. Assign a narrow regression test to a GPT-6.2 Sol worker, review the patch independently and rerun node desktop/cycle.cjs. Stop after the checks pass. On a quota limit, leave the checkpoint for the next available five-hour block.', ''].join('\n'));
}
for (const [name, ...args] of gates) {
    const task = 'Reproduce ' + name + ' from desktop with `node ' + args.join(' ') + '`. Inspect the first failure and fix its cause without weakening the test.';
    write(task);
    console.log('Checking ' + name);
    const child = spawnSync(process.execPath, args, { stdio: 'inherit', timeout: 180000, windowsHide: true });
    if (child.status !== 0) {
        results.push('- Incomplete | ' + name);
        write(task);
        console.error(child.error?.message || 'Inspect the failure above. See NEXT.md.');
        process.exit(1);
    }
    results.push('- Passed | ' + name);
}
write('All automated gates passed. Ask Antigravity for an independent review of keyboard navigation, cancellation and data retention using synthetic inputs. Verify its report locally. Only reopen implementation for a reproducible issue or a new request.');
console.log('All checks passed.');
