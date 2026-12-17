/**
 * The run-status rule, case by case, as mozilla-central's
 * `testing/timings/profile-worker.js` decides it. `test/model.test.ts` reads the
 * table through `lib/model/run-status.ts`, `test/try-parity.test.ts` through the
 * two readers of a profile.
 */

/** The fields of a `Test` marker the rule reads. */
export interface TestMarkerCase {
    status?: string;
    /** The status that was expected, when it is not `status`. */
    expected?: string;
    known_intermittent?: string;
    color?: string;
    unexpected_subtests?: number;
    message?: string;
}

/** A `TestStatus` marker of the test. */
export interface StatusLineCase {
    /** The marker's name. */
    name: string;
    color?: string;
    /** What was expected first, when it is not this result. */
    expected?: string;
    subtest?: string;
    message?: string;
    /** When it was logged, negative before the first run. The lines that do not say are at 1, 2, 3… */
    at?: number;
}

export interface RunCase {
    test: TestMarkerCase;
    /** `null`: the run is not recorded. */
    status: string | null;
    message: string | null;
    /**
     * What the status lines of the run say, failures first. None when absent.
     * `null`: a line that says nothing, which the readers of a profile leave out.
     */
    lines?: (string | null)[];
    /** A first attempt: it did not pass, has no `expected`, and the test ran again among the retries. */
    isRetried?: boolean;
    /** It is one of the runs the harness made again. */
    isRerun?: boolean;
}

/** One test: its first run, from 0 to 9, and what was logged about it. */
export interface RunStatusScenario extends RunCase {
    label: string;
    /** The test as its markers name it, and its path. A wpt URL when absent. */
    id?: string;
    path?: string;
    logged: StatusLineCase[];
    /** The runs after the first. */
    later?: (RunCase & { start: number; end: number })[];
    /** When the tests that failed ran again. */
    retry?: [start: number, end: number];
}

const FAIL: StatusLineCase = { name: 'FAIL', color: 'orange', subtest: 's1', message: 'assert_true' };
const UNEXPECTED_PASS: StatusLineCase = { name: 'UNEXPECTED-PASS', color: 'orange', subtest: 's2' };

const WILL_RETRY = 'Test failed or timed out, will retry';

export const RUN_STATUS_SCENARIOS: RunStatusScenario[] = [
    // The test did what its metadata says.
    { label: 'OK, nothing unexpected', test: { status: 'OK', color: 'green' }, logged: [], status: 'PASS', message: null },
    { label: 'a reftest PASS', test: { status: 'PASS', color: 'green' }, logged: [], status: 'PASS', message: null },
    { label: 'an expected ERROR', test: { status: 'ERROR', color: 'red' }, logged: [], status: 'EXPECTED-FAIL', message: null },
    { label: 'an expected CRASH', test: { status: 'CRASH', color: 'red' }, logged: [], status: 'EXPECTED-FAIL', message: null },
    { label: 'an expected reftest FAIL', test: { status: 'FAIL', color: 'green' }, logged: [], status: 'EXPECTED-FAIL', message: null },
    { label: 'an expected TIMEOUT', test: { status: 'TIMEOUT', color: 'yellow', message: 'timed out' }, logged: [], status: 'EXPECTED-FAIL', message: 'timed out' },
    {
        label: 'a test disabled in its metadata',
        test: { status: 'SKIP', color: 'yellow', message: 'disabled: https://bugzilla.mozilla.org/show_bug.cgi?id=1' },
        logged: [],
        status: 'SKIP',
        message: 'disabled: https://bugzilla.mozilla.org/show_bug.cgi?id=1',
    },
    {
        label: 'OK with an expected subtest failure',
        test: { status: 'OK', color: 'green' },
        logged: [{ name: 'KNOWN-FAIL', color: 'yellow', subtest: 's1' }],
        status: 'PASS',
        message: null,
    },
    {
        label: 'OK with a known intermittent subtest pass',
        test: { status: 'OK', color: 'yellow' },
        logged: [{ name: 'KNOWN-INTERMITTENT-PASS', color: 'yellow', subtest: 's1' }],
        status: 'PASS',
        message: null,
    },
    { label: 'a known intermittent OK', test: { status: 'OK', expected: 'TIMEOUT', color: 'yellow' }, logged: [], status: 'PASS', message: null },

    // The test's own result is not the expected one.
    { label: 'an unexpected ERROR', test: { status: 'ERROR', expected: 'OK', color: 'red', message: 'e' }, logged: [], status: 'FAIL', message: 'e' },
    { label: 'an unexpected PRECONDITION_FAILED', test: { status: 'PRECONDITION_FAILED', expected: 'OK', color: 'orange' }, logged: [], status: 'FAIL', message: null },
    { label: 'an unexpected CRASH', test: { status: 'CRASH', expected: 'OK', color: 'red' }, logged: [], status: 'CRASH', message: null },
    {
        // The pages show what failed first, as they do for a failure.
        label: 'an unexpected TIMEOUT wins over a failing subtest',
        test: { status: 'TIMEOUT', expected: 'OK', color: 'yellow', message: 't' },
        logged: [FAIL],
        status: 'TIMEOUT',
        message: 'assert_true',
        lines: ['assert_true'],
    },
    {
        // Unlike a timeout, it keeps its own message.
        label: 'an unexpected CRASH after a failing check',
        test: { status: 'CRASH', expected: 'OK', color: 'red', message: 'crashed' },
        logged: [FAIL],
        status: 'CRASH',
        message: 'crashed',
        lines: ['assert_true'],
    },
    { label: 'an unexpected OK', test: { status: 'OK', expected: 'ERROR', color: 'orange' }, logged: [], status: 'UNEXPECTED-PASS', message: null },

    // A known intermittent result of the test itself: a failure when a pass is expected first.
    {
        label: '[PASS, FAIL] that failed',
        test: { status: 'FAIL', expected: 'PASS', known_intermittent: 'FAIL', color: 'yellow', message: 'm' },
        logged: [],
        status: 'FAIL',
        message: 'm',
    },
    {
        label: '[OK, TIMEOUT] that timed out',
        test: { status: 'TIMEOUT', expected: 'OK', known_intermittent: 'TIMEOUT', color: 'yellow', message: 't' },
        logged: [],
        status: 'TIMEOUT',
        message: 't',
    },
    {
        label: '[TIMEOUT, FAIL] that failed',
        test: { status: 'FAIL', expected: 'TIMEOUT', known_intermittent: 'FAIL', color: 'yellow', message: 'm' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 'm',
    },
    {
        label: '[TIMEOUT, FAIL] that failed, in an older profile',
        test: { status: 'FAIL', expected: 'TIMEOUT', color: 'yellow', message: 'm' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 'm',
    },
    {
        label: '[FAIL, TIMEOUT] that timed out',
        test: { status: 'TIMEOUT', expected: 'FAIL', known_intermittent: 'TIMEOUT', color: 'yellow', message: 't' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 't',
    },
    {
        label: 'a TIMEOUT where only FAIL is expected',
        test: { status: 'TIMEOUT', expected: 'FAIL', color: 'yellow', message: 't' },
        logged: [],
        status: 'TIMEOUT',
        message: 't',
    },
    {
        label: 'a FAIL where only TIMEOUT is expected',
        test: { status: 'FAIL', expected: 'TIMEOUT', color: 'orange', message: 'm' },
        logged: [],
        status: 'FAIL',
        message: 'm',
    },
    {
        // So is an older profile's [TIMEOUT, ERROR]: only yellow says known intermittent there.
        label: 'an ERROR where only TIMEOUT is expected',
        test: { status: 'ERROR', expected: 'TIMEOUT', color: 'red', message: 'e' },
        logged: [],
        status: 'FAIL',
        message: 'e',
    },
    { label: 'a CRASH where only TIMEOUT is expected', test: { status: 'CRASH', expected: 'TIMEOUT', color: 'red' }, logged: [], status: 'CRASH', message: null },
    {
        label: '[TIMEOUT, CRASH] that crashed',
        test: { status: 'CRASH', expected: 'TIMEOUT', known_intermittent: 'CRASH', color: 'red' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: null,
    },
    {
        label: '[TIMEOUT, FAIL] that failed, with an unexpected subtest failure',
        test: { status: 'FAIL', expected: 'TIMEOUT', known_intermittent: 'FAIL', color: 'orange', unexpected_subtests: 1 },
        logged: [FAIL],
        status: 'FAIL',
        message: 'assert_true',
        lines: ['assert_true'],
    },

    // The subtests decide.
    {
        label: 'OK with an unexpected subtest failure',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 1 },
        logged: [FAIL],
        status: 'FAIL',
        message: 'assert_true',
        lines: ['assert_true'],
    },
    {
        label: 'OK with a flaky subtest: [PASS, FAIL] that failed',
        test: { status: 'OK', color: 'yellow' },
        logged: [{ name: 'KNOWN-INTERMITTENT-FAIL', color: 'yellow', expected: 'PASS', subtest: 's1' }],
        status: 'FAIL',
        message: 's1',
        lines: ['s1'],
    },
    {
        label: 'OK with a subtest failing another way: [TIMEOUT, NOTRUN] that did not run',
        test: { status: 'OK', color: 'yellow' },
        logged: [{ name: 'KNOWN-INTERMITTENT-NOTRUN', color: 'yellow', expected: 'TIMEOUT', subtest: 's1' }],
        status: 'PASS',
        message: null,
    },
    {
        label: 'OK with a known intermittent subtest failure, in an older profile',
        test: { status: 'OK', color: 'yellow' },
        logged: [{ name: 'KNOWN-INTERMITTENT-FAIL', color: 'yellow', subtest: 's1' }],
        status: 'PASS',
        message: null,
    },
    {
        label: 'a flaky subtest, and a failure that is only counted',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 1, message: 'leak' },
        logged: [{ name: 'KNOWN-INTERMITTENT-FAIL', color: 'yellow', expected: 'PASS', subtest: 's1' }],
        status: 'FAIL',
        message: 's1',
        lines: ['s1'],
    },
    {
        label: 'an expected TIMEOUT with an unexpected subtest failure',
        test: { status: 'TIMEOUT', color: 'yellow', unexpected_subtests: 1, message: 'timed out' },
        logged: [FAIL],
        status: 'FAIL',
        message: 'assert_true',
        lines: ['assert_true'],
    },
    {
        label: 'an expected ERROR with an unexpected subtest failure',
        test: { status: 'ERROR', color: 'red', unexpected_subtests: 1 },
        logged: [FAIL],
        status: 'FAIL',
        message: 'assert_true',
        lines: ['assert_true'],
    },
    {
        label: 'OK with only an unexpected subtest pass',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 1 },
        logged: [UNEXPECTED_PASS],
        status: 'UNEXPECTED-PASS',
        message: null,
        lines: ['s2'],
    },
    {
        label: 'an expected TIMEOUT with only an unexpected subtest pass',
        test: { status: 'TIMEOUT', color: 'yellow', unexpected_subtests: 1 },
        logged: [UNEXPECTED_PASS],
        status: 'UNEXPECTED-PASS',
        message: null,
        lines: ['s2'],
    },
    {
        // Orange for its subtest, not for itself.
        label: 'an expected PRECONDITION_FAILED with only an unexpected subtest pass',
        test: { status: 'PRECONDITION_FAILED', color: 'orange', unexpected_subtests: 1 },
        logged: [UNEXPECTED_PASS],
        status: 'UNEXPECTED-PASS',
        message: null,
        lines: ['s2'],
    },
    {
        label: 'a failure wins over an unexpected pass logged before it',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 2 },
        logged: [UNEXPECTED_PASS, FAIL],
        status: 'FAIL',
        message: 'assert_true',
        lines: ['assert_true', 's2'],
    },
    {
        label: 'OK with a failure counted, and no marker for it',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 1, message: 'leak' },
        logged: [],
        status: 'FAIL',
        message: 'leak',
    },
    {
        label: 'more unexpected results than the markers explain',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 2 },
        logged: [UNEXPECTED_PASS],
        status: 'FAIL',
        message: null,
        lines: ['s2'],
    },
    {
        label: 'an expected TIMEOUT with a failure counted, and no marker for it',
        test: { status: 'TIMEOUT', color: 'yellow', unexpected_subtests: 1, message: 'timed out' },
        logged: [],
        status: 'FAIL',
        message: 'timed out',
    },
    {
        label: 'a failed result that says nothing',
        test: { status: 'OK', color: 'orange', unexpected_subtests: 1, message: 'leak' },
        logged: [{ name: 'FAIL', color: 'orange' }],
        status: 'FAIL',
        message: 'leak',
        lines: [null],
    },

    // Not a result at all.
    { label: 'a marker with no status', test: {}, logged: [], status: 'UNKNOWN', message: null },

    // A first attempt has no `expected`: the `retry` group says it was one.
    {
        label: 'a first attempt that failed, and its rerun',
        id: 'xpcshell.toml:toolkit/x/test_retried_fail.js',
        path: 'toolkit/x/test_retried_fail.js',
        test: { status: 'FAIL', color: 'orange', message: WILL_RETRY },
        logged: [
            { name: 'FAIL', color: 'orange', message: '[run_test : 12] 2 == 1' },
            { name: 'FAIL', color: 'orange', message: '[run_test : 12] 2 == 1', at: 61 },
        ],
        status: 'FAIL',
        message: '[run_test : 12] 2 == 1',
        lines: ['[run_test : 12] 2 == 1'],
        isRetried: true,
        retry: [50, 90],
        later: [
            {
                start: 60,
                end: 69,
                test: { status: 'FAIL', expected: 'PASS', color: 'orange', message: 'xpcshell return code: 0' },
                status: 'FAIL',
                message: '[run_test : 12] 2 == 1',
                lines: ['[run_test : 12] 2 == 1'],
                isRerun: true,
            },
        ],
    },
    {
        label: 'a first attempt that timed out, and its rerun that passed',
        id: 'toolkit/x/test_retried_timeout.js',
        path: 'toolkit/x/test_retried_timeout.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'TIMEOUT',
        message: 'Test timed out',
        isRetried: true,
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a first attempt that crashed, and its rerun that timed out',
        id: 'toolkit/x/test_retried_crash.js',
        path: 'toolkit/x/test_retried_crash.js',
        test: { status: 'CRASH', color: 'red', message: 'Test crashed, will retry' },
        logged: [],
        status: 'CRASH',
        message: 'Test crashed, will retry',
        isRetried: true,
        retry: [50, 90],
        later: [
            {
                start: 60,
                end: 69,
                test: { status: 'TIMEOUT', expected: 'PASS', color: 'yellow', message: 'Test timed out' },
                status: 'TIMEOUT',
                message: 'Test timed out',
                isRerun: true,
            },
        ],
    },
    {
        // A job stopped before its `retry` group leaves nothing to tell the two apart.
        label: 'the same timeout when the test did not run again',
        id: 'toolkit/x/test_timeout_alone.js',
        path: 'toolkit/x/test_timeout_alone.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 'Test timed out',
    },
    {
        label: 'a rerun that starts a few milliseconds before its retry group',
        id: 'toolkit/x/test_early_rerun.js',
        path: 'toolkit/x/test_early_rerun.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'TIMEOUT',
        message: 'Test timed out',
        isRetried: true,
        retry: [54.4, 90],
        later: [{ start: 50, end: 59, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a test that ran twice, the second time not as a retry',
        id: 'toolkit/x/test_twice.js',
        path: 'toolkit/x/test_twice.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 'Test timed out',
        retry: [50, 90],
        later: [{ start: 20, end: 29, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null }],
    },
    {
        // It says what was expected, so it needs no rerun to be a failure.
        label: 'a failure that was not expected, and a later run among the retries',
        id: 'toolkit/x/test_unexpected_then_rerun.js',
        path: 'toolkit/x/test_unexpected_then_rerun.js',
        test: { status: 'FAIL', expected: 'PASS', color: 'orange', message: 'xpcshell return code: 1' },
        logged: [],
        status: 'FAIL',
        message: 'xpcshell return code: 1',
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a skip, and a later run among the retries',
        id: 'toolkit/x/test_skip_then_rerun.js',
        path: 'toolkit/x/test_skip_then_rerun.js',
        test: { status: 'SKIP', color: 'yellow', message: 'skip-if: debug' },
        logged: [],
        status: 'SKIP',
        message: 'skip-if: debug',
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },

    // What the manifest says.
    {
        label: 'fail-if, and the test failed',
        id: 'toolkit/x/test_fail_if.js',
        path: 'toolkit/x/test_fail_if.js',
        test: { status: 'FAIL', color: 'green' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: null,
    },
    {
        label: 'fail-if, and the test passed',
        id: 'toolkit/x/test_fail_if_passed.js',
        path: 'toolkit/x/test_fail_if_passed.js',
        test: { status: 'PASS', expected: 'FAIL', color: 'orange' },
        logged: [],
        status: 'UNEXPECTED-PASS',
        message: null,
    },
    {
        label: 'a skip that says why',
        id: 'toolkit/x/test_skip_if.js',
        path: 'toolkit/x/test_skip_if.js',
        test: { status: 'SKIP', color: 'yellow', message: "skip-if: os == 'linux'" },
        logged: [],
        status: 'SKIP',
        message: "skip-if: os == 'linux'",
    },
    { label: 'a skip that gives no reason', test: { status: 'SKIP', color: 'yellow' }, logged: [], status: null, message: null },

    // The lines of a run, and only its own.
    {
        label: 'a pass with a failure logged after SimpleTest.finish()',
        id: 'browser/x/test_late_failure.html',
        path: 'browser/x/test_late_failure.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'Test had failures, will retry' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'logged result after SimpleTest.finish()' }],
        status: 'FAIL',
        message: 'logged result after SimpleTest.finish()',
        lines: ['logged result after SimpleTest.finish()'],
        // A failure by what was logged: its rerun is not what says so.
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a pass with a failure counted, and no line for it',
        id: 'browser/x/test_counted_failure.html',
        path: 'browser/x/test_counted_failure.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'Test had failures, will retry' },
        logged: [],
        status: 'FAIL',
        message: 'Test had failures, will retry',
    },
    {
        label: 'a todo that passed',
        id: 'browser/x/test_todo.html',
        path: 'browser/x/test_todo.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1 },
        logged: [{ name: 'UNEXPECTED-PASS', color: 'orange', message: 'this works now' }],
        status: 'UNEXPECTED-PASS',
        message: null,
        lines: ['this works now'],
    },
    {
        label: 'a failed check that has a name and no message',
        id: 'browser/x/browser_named_check.js',
        path: 'browser/x/browser_named_check.js',
        test: { status: 'FAIL', expected: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'finished in 12ms' },
        logged: [{ name: 'FAIL', color: 'orange', subtest: 'Test timed out.' }],
        status: 'FAIL',
        message: 'Test timed out.',
        lines: ['Test timed out.'],
    },
    {
        label: 'an error logged first gives a failure its message',
        id: 'toolkit/x/test_error_line.js',
        path: 'toolkit/x/test_error_line.js',
        test: { status: 'FAIL', expected: 'PASS', color: 'orange', message: 'xpcshell return code: 0' },
        logged: [
            { name: 'ERROR', color: 'red', message: 'Unexpected exception' },
            { name: 'FAIL', color: 'orange', message: '[run_test : 3] false == true' },
        ],
        status: 'FAIL',
        message: 'Unexpected exception',
        lines: ['Unexpected exception', '[run_test : 3] false == true'],
    },
    {
        label: 'an error logged in a run that passed',
        id: 'toolkit/x/test_error_noise.js',
        path: 'toolkit/x/test_error_noise.js',
        test: { status: 'PASS', color: 'green' },
        logged: [{ name: 'ERROR', color: 'red', message: 'noise' }],
        status: 'PASS',
        message: null,
        lines: ['noise'],
    },
    {
        // The harness had already reported the test: its marker is green.
        label: 'a failure logged after the run ended',
        id: 'browser/x/test_after.html',
        path: 'browser/x/test_after.html',
        test: { status: 'PASS', color: 'green' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'Extra popuphiding event fired', at: 40 }],
        status: 'FAIL',
        message: 'Extra popuphiding event fired',
        lines: ['Extra popuphiding event fired'],
    },
    {
        label: 'a failure logged after each of two runs counts for the run before it',
        id: 'browser/x/test_after_each.html',
        path: 'browser/x/test_after_each.html',
        test: { status: 'PASS', color: 'green' },
        logged: [
            { name: 'FAIL', color: 'orange', message: 'between the runs', at: 15 },
            { name: 'FAIL', color: 'orange', message: 'after the last run', at: 40 },
        ],
        status: 'FAIL',
        message: 'between the runs',
        lines: ['between the runs'],
        later: [
            {
                start: 20,
                end: 29,
                test: { status: 'PASS', color: 'green' },
                status: 'FAIL',
                message: 'after the last run',
                lines: ['after the last run'],
            },
        ],
    },
    {
        label: 'a failure logged before the first run of the test',
        id: 'browser/x/test_before.html',
        path: 'browser/x/test_before.html',
        test: { status: 'PASS', color: 'green' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'too early', at: -1 }],
        status: 'PASS',
        message: null,
    },
    {
        label: 'a failure logged the millisecond a run ends and the next one starts',
        id: 'browser/x/test_boundary.html',
        path: 'browser/x/test_boundary.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'Test had failures, will retry' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'on the boundary', at: 9 }],
        status: 'FAIL',
        message: 'on the boundary',
        lines: ['on the boundary'],
        later: [{ start: 9, end: 19, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null }],
    },
];

/** A run of the profile below, with what the table says of it. */
export interface ScenarioRun extends RunCase {
    label: string;
    /** The index of its `Test` marker. */
    marker: number;
    path: string;
    start: number;
    end: number;
}

/** How far apart the scenarios are in the profile. */
const SLOT = 100;

/**
 * One profile with every scenario, each in a time slot of its own, and its
 * runs in marker order. A log line that is no result sits in every first run.
 */
export function scenariosProfile(scenarios: readonly RunStatusScenario[] = RUN_STATUS_SCENARIOS): {
    profile: unknown;
    runs: ScenarioRun[];
} {
    const strings: string[] = ['test'];
    const stringId = (value: string): number => {
        const known = strings.indexOf(value);
        return known === -1 ? strings.push(value) - 1 : known;
    };
    const name: number[] = [];
    const data: unknown[] = [];
    const startTime: number[] = [];
    const endTime: number[] = [];
    const push = (markerName: string, markerData: unknown, start: number, end: number): number => {
        name.push(stringId(markerName));
        data.push(markerData);
        startTime.push(start);
        endTime.push(end);
        return name.length - 1;
    };
    const runs: ScenarioRun[] = [];

    scenarios.forEach((scenario, index) => {
        // A variant with a slash in every other URL, and one Mozilla test.
        const url = `/dom/scenario-${index}.html${index % 2 === 0 ? '?url=/common/x.html' : ''}`;
        const id = scenario.id ?? (index === 0 ? '/_mozilla/dom/scenario-0.html' : url);
        const path =
            scenario.path ??
            (index === 0 ? 'testing/web-platform/mozilla/tests/dom/scenario-0.html' : `testing/web-platform/tests${url}`);
        const origin = index * SLOT;

        scenario.logged.forEach((line, offset) => {
            const at = origin + (line.at ?? 1 + offset);
            push(
                line.name,
                {
                    type: 'TestStatus',
                    test: id,
                    ...(line.subtest === undefined ? {} : { subtest: line.subtest }),
                    ...(line.color === undefined ? {} : { color: line.color }),
                    ...(line.expected === undefined ? {} : { expected: line.expected }),
                    ...(line.message === undefined ? {} : { message: line.message }),
                },
                at,
                at
            );
        });
        push('INFO', { type: 'TestStatus', test: id, message: 'a log line' }, origin + 5, origin + 5);

        const first = { ...scenario, start: 0, end: 9 };
        for (const run of [first, ...(scenario.later ?? [])]) {
            const marker = push(
                'test',
                { type: 'Test', test: id, name: id.split('/').pop(), ...run.test },
                origin + run.start,
                origin + run.end
            );
            runs.push({
                label: run === first ? scenario.label : `${scenario.label}: the run at ${run.start}`,
                marker,
                path,
                start: origin + run.start,
                end: origin + run.end,
                test: run.test,
                status: run.status,
                message: run.message,
                lines: run.lines ?? [],
                isRetried: run.isRetried ?? false,
                isRerun: run.isRerun ?? false,
            });
        }
        if (scenario.retry !== undefined) {
            // Named as the runs are, like the group markers of a real profile.
            push('test', { type: 'Text', text: 'retry' }, origin + scenario.retry[0], origin + scenario.retry[1]);
        }
    });

    return {
        profile: {
            meta: { startTime: 0 },
            threads: [{ stringArray: strings, markers: { length: name.length, name, data, startTime, endTime } }],
        },
        runs,
    };
}
