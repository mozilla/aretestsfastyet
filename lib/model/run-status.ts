/**
 * The status of a test run, from the markers of a job's profile.
 *
 * The rule of mozilla-central's `testing/timings/profile-worker.js`, which writes
 * the files a try push is compared against, so both give a run the same status
 * and the same failure message. It reads what the markers say was expected of
 * the test and of the results logged for the run, whatever ran the test.
 */

import { normalizeMessage } from './failure-message.ts';
import type { ProfileThread } from './test-markers.ts';

type MarkerTable = NonNullable<ProfileThread['markers']>;
type MarkerData = NonNullable<NonNullable<MarkerTable['data']>[number]>;

interface TimeRange {
    start: number;
    end: number;
}

interface TestRun {
    /** The index of its `Test` marker. */
    marker: number;
    start: number;
    end: number;
}

/** A `TestStatus` marker that counts for a run: logged during it, or after it. */
export interface StatusLine {
    /** The index of the marker, which is how its stack is found. */
    marker: number;
    time: number;
    /** The marker's name: `FAIL`, `ERROR`, `UNEXPECTED-PASS`, `KNOWN-INTERMITTENT-TIMEOUT`… */
    name: string;
    subtest: string | null;
    message: string | null;
    /** Not the result that was expected. An `ERROR` that was is kept for its message. */
    isUnexpected: boolean;
    /** A pass where a failure was expected. */
    isPass: boolean;
    isKnownIntermittent: boolean;
}

/** What `indexRuns` reads from a profile, once. */
export interface RunIndex {
    markers: MarkerTable;
    /** When the tests ran in parallel, in a job that has such a phase. */
    parallelRanges: TimeRange[];
    /** When the tests that failed ran again. */
    retryRanges: TimeRange[];
    /** The runs of each test, by the id its markers give it, in start order. */
    runsByTest: Map<string, TestRun[]>;
    /** The status lines of each run, by the index of its `Test` marker, in log order. */
    linesByRun: Map<number, StatusLine[]>;
}

export interface RunOutcome {
    /** `PASS`, `FAIL-PARALLEL`, `EXPECTED-FAIL`, `SKIP`… */
    status: string;
    message: string | null;
    /** The run's status lines, failures first. */
    lines: StatusLine[];
    /** A first attempt: it did not pass, has no `expected`, and the test ran again among the retries. */
    isRetried: boolean;
    /** It is one of the runs the harness made again. */
    isRerun: boolean;
}

/** The statuses that say whether the run was in the parallel phase. */
const STATUSES_WITH_MODE = ['TIMEOUT', 'FAIL', 'PASS'];

const isPassStatus = (status: string | undefined): boolean => status === 'PASS' || status === 'OK';

const overlaps = (start: number, end: number, ranges: readonly TimeRange[]): boolean =>
    ranges.some((range) => start < range.end && end > range.start);

/** The test a `Test` marker is a run of, as the other markers name it. */
export function markerTestId(data: MarkerData): string {
    return data.test || data.name || '';
}

/** What a status line says: its message, or the subtest it is the result of. */
export function statusLineText(line: StatusLine): string | null {
    return line.message || line.subtest || null;
}

export function indexRuns(thread: ProfileThread): RunIndex {
    const markers = thread.markers ?? {};
    const strings = thread.stringArray ?? [];
    const data = markers.data ?? [];
    const length = markers.length ?? data.length;
    const startOf = (i: number): number => markers.startTime?.[i] ?? 0;
    const endOf = (i: number): number => markers.endTime?.[i] ?? 0;
    const testStringId = strings.indexOf('test');

    const parallelRanges: TimeRange[] = [];
    const retryRanges: TimeRange[] = [];
    const runsByTest = new Map<string, TestRun[]>();
    const linesByTest = new Map<string, StatusLine[]>();
    const push = <T>(map: Map<string, T[]>, test: string, value: T): void => {
        const list = map.get(test);
        if (list === undefined) {
            map.set(test, [value]);
        } else {
            list.push(value);
        }
    };

    for (let i = 0; i < length; i++) {
        const marker = data[i];
        if (!marker) {
            continue;
        }
        if (marker.type === 'Text') {
            if (marker.text === 'parallel') {
                parallelRanges.push({ start: startOf(i), end: endOf(i) });
            } else if (marker.text === 'retry') {
                retryRanges.push({ start: startOf(i), end: endOf(i) });
            }
        } else if (marker.type === 'TestStatus' && marker.test) {
            const name = strings[markers.name?.[i] ?? -1] ?? '';
            const isKnownIntermittent = name.startsWith('KNOWN-INTERMITTENT-');
            // A known intermittent failure counts when a pass is expected first:
            // `[TIMEOUT, NOTRUN]` is two ways of failing.
            const isUnexpected = isKnownIntermittent
                ? name !== 'KNOWN-INTERMITTENT-PASS' && marker.expected === 'PASS'
                : marker.color === 'orange';
            if (isUnexpected || name === 'ERROR') {
                push(linesByTest, marker.test, {
                    marker: i,
                    time: startOf(i),
                    name,
                    subtest: marker.subtest || null,
                    message: normalizeMessage(marker.message) || null,
                    isUnexpected,
                    isPass: name === 'UNEXPECTED-PASS',
                    isKnownIntermittent,
                });
            }
        } else if (marker.type === 'Test' && markers.name?.[i] === testStringId) {
            push(runsByTest, markerTestId(marker), { marker: i, start: startOf(i), end: endOf(i) });
        }
    }

    for (const runs of runsByTest.values()) {
        runs.sort((a, b) => a.start - b.start);
    }
    // A line logged when a run ends and the next one of the test starts belongs
    // to the run that ends, and so does a line logged after a run.
    const linesByRun = new Map<number, StatusLine[]>();
    for (const [test, lines] of linesByTest) {
        const runs = runsByTest.get(test) ?? [];
        for (const line of lines.sort((a, b) => a.time - b.time)) {
            const run =
                runs.find((candidate) => line.time >= candidate.start && line.time <= candidate.end) ??
                runs.filter((candidate) => candidate.end < line.time).at(-1);
            if (run === undefined) {
                continue;
            }
            const ofRun = linesByRun.get(run.marker);
            if (ofRun === undefined) {
                linesByRun.set(run.marker, [line]);
            } else {
                ofRun.push(line);
            }
        }
    }

    return { markers, parallelRanges, retryRanges, runsByTest, linesByRun };
}

/**
 * `unexpected` are the run's unexpected results. The test's own result has no
 * `expected` when it is the expected one, and also when the harness is going to
 * run the test again.
 */
function statusOf(data: MarkerData, unexpected: readonly StatusLine[], isRetried: boolean): string {
    const { status, expected } = data;
    if (!status) {
        return 'UNKNOWN';
    }
    if (status === 'SKIP') {
        return status;
    }

    // One of the results the test is known to have. Older profiles only say so
    // with the colour.
    const isKnownIntermittent =
        data.known_intermittent !== undefined || (data.color === 'yellow' && status !== 'TIMEOUT');
    const hasFailure = unexpected.some((line) => !line.isPass);
    // An unexpected ERROR is red like an expected one: it is only counted.
    const hasCountedFailure =
        (data.unexpected_subtests ?? 0) > unexpected.filter((line) => !line.isKnownIntermittent).length;

    if (!isPassStatus(status)) {
        const isUnexpected =
            expected === undefined ? isRetried : isPassStatus(expected) || !isKnownIntermittent;
        if (isUnexpected) {
            return status === 'TIMEOUT' || status === 'CRASH' ? status : 'FAIL';
        }
        if (hasFailure || hasCountedFailure || (data.color === 'orange' && unexpected.length === 0)) {
            return 'FAIL';
        }
        return unexpected.length > 0 ? 'UNEXPECTED-PASS' : 'EXPECTED-FAIL';
    }

    if (hasFailure || hasCountedFailure) {
        return 'FAIL';
    }
    return unexpected.length > 0 || (expected !== undefined && !isKnownIntermittent)
        ? 'UNEXPECTED-PASS'
        : 'PASS';
}

/**
 * The outcome of the run a `Test` marker is, or `null` for a run that is not
 * recorded: a `SKIP` that gives no reason.
 */
export function runOutcome(index: RunIndex, marker: number): RunOutcome | null {
    const { markers } = index;
    const data = markers.data?.[marker] ?? {};
    const start = markers.startTime?.[marker] ?? 0;
    const end = markers.endTime?.[marker] ?? 0;
    const lines = index.linesByRun.get(marker) ?? [];

    // The test runs again in the `retry` group. The later run can start a few
    // milliseconds before the group does.
    const isRetried =
        !!data.status &&
        !isPassStatus(data.status) &&
        data.status !== 'SKIP' &&
        data.expected === undefined &&
        (index.runsByTest.get(markerTestId(data)) ?? []).some(
            (run) => run.start > start && overlaps(run.start, run.end, index.retryRanges)
        );

    let status = statusOf(
        data,
        lines.filter((line) => line.isUnexpected),
        isRetried
    );
    let message = normalizeMessage(data.message) || null;
    if (status === 'SKIP' && message === null) {
        return null;
    }
    // A failure says what failed first. A timeout too, which only the pages
    // show: the published files keep no message for one.
    const failure = lines.find((line) => !line.isPass);
    if (failure !== undefined && (status === 'FAIL' || status === 'TIMEOUT')) {
        message = statusLineText(failure) ?? message;
    }
    if (STATUSES_WITH_MODE.includes(status) && index.parallelRanges.length > 0) {
        status += overlaps(start, end, index.parallelRanges) ? '-PARALLEL' : '-SEQUENTIAL';
    }

    return {
        status,
        message,
        lines: [...lines.filter((line) => !line.isPass), ...lines.filter((line) => line.isPass)],
        isRetried,
        isRerun: overlaps(start, end, index.retryRanges),
    };
}
