/**
 * Per-test outcomes from a job's `profile_resource-usage.json`.
 *
 * The **only** source of per-test results for one job run. Nothing publishes a
 * per-push or per-task aggregate of them, so `try.html` (`old/try.html:955`,
 * `profile-worker.js:112`) reads the job's own profile and pulls the
 * `Test`/`TestStatus`/`Crash` markers out of it. This is that read, and it is
 * shared rather than copied: `test/try-parity.test.ts` exists because there
 * are already three parsers of these markers in the tree, and a fourth is what
 * that test was written to prevent.
 *
 * Lifted verbatim out of `cli/commands/try.ts`, which still re-exports it, so
 * that `fx-tests task <taskId>` — the same read against one task instead of a
 * push — could call it rather than grow a copy.
 */

import { uploadedProfileName } from '../links.ts';
import { normalizeMessage } from './failure-message.ts';
import { partitionMarkerMessages } from './marker-messages.ts';
import { indexRuns, markerTestId, runOutcome, statusLineText } from './run-status.ts';
import {
    type TestPathDropReason,
    describeTestPathDrop,
    markerTestPath,
    normalizeTestPath,
} from './test-path.ts';

/**
 * The job run a profile belongs to, as the parser needs it.
 *
 * Structural rather than `TreeherderJob`: these three fields are all the
 * parser reads, and `fx-tests task` has no Treeherder job to hand — it is
 * given a task ID and asks Taskcluster for the name. A `TreeherderJob` still
 * satisfies it, so `fx-tests try` passes one unchanged.
 */
export interface MarkerJob {
    /** e.g. `test-linux2404-64/debug-xpcshell-3`. */
    jobName: string;
    taskId: string;
    /** Taskcluster's `runs/<n>`. */
    retryId: number;
}

/** One test's outcome in one job run, from the job's profile. */
export interface TestTiming {
    path: string;
    status: string;
    /**
     * What the run says of itself: for a failure what failed first, otherwise the
     * `Test` marker's own message. `lib/model/run-status.ts` decides.
     */
    message: string | null;
    /** What each of `details` says, once each, profile notices partitioned out. */
    messages: string[];
    profileFilenames: string[];
    jobName: string;
    taskId: string;
    /** The **job-level** retry, Taskcluster's `runs/<n>` — a different axis from `isRerun`. */
    retryId: number;
    /**
     * True when the marker fell inside the harness's rerun phase.
     *
     * `site/try-view.ts` calls this field `isRetry` and its derived flag
     * `passedOnRetry`; the table in `lib/model/try-jobs.ts` lines the two
     * vocabularies up and says why the page's cannot simply be renamed.
     */
    isRerun: boolean;
    /** When the execution started, in ms from the profile's `meta.startTime`. */
    start: number;
    /** How long it ran, in ms. `0` for a synthetic crash entry. */
    duration: number;
    /** The minidump a crash uploaded, when a `Crash` marker named one. */
    minidump: string | null;
    /**
     * The status lines of this execution, failures first and otherwise in log
     * order, each with the marker's stack when it has one — **not**
     * deduplicated, unlike `messages`: two leak reports with one message and
     * two different stacks are two leaks. The profile-upload notices are left
     * out, as in `messages`.
     */
    details: MessageDetail[];
}

/** One `TestStatus` line, as `task.html` and `try.html` list them. */
export interface MessageDetail {
    /** The line's message, or the subtest it is the result of. */
    message: string;
    /** The marker's name: `FAIL`, `ERROR`, `UNEXPECTED-PASS`… */
    status: string;
    /** The marker's stack, one frame per line, or `null`. */
    stack: string | null;
}

/**
 * Whether these bytes are a *streamed* profile rather than a finished one.
 *
 * A job killed for exceeding its `maxRunTime` never gets to write a profile,
 * so what its artifact holds is whatever the profiler had streamed out so far:
 * newline-delimited JSON — a `{"type":"meta",…}` header followed by one
 * document per thread and per chunk — rather than the single object a finished
 * job uploads. `JSON.parse` on the whole thing fails at the first newline,
 * which is why these used to be counted as unreadable.
 *
 * They are neither a read failure nor a data-generation bug, and this tool
 * does not read the format. Telling the two apart is the point: "could not be
 * read" sends a reader looking for a broken download, while "the job was
 * killed" sends them to the job's duration, which is the actual problem.
 *
 * Detected on the shape rather than the parse error, so the check says what it
 * means: a complete JSON document, then more input. Measured on try push
 * 717fc67feaa071, where 57 of 124 fetched profiles are this — 34 to 50 MB
 * each, every one of them a `{"type":"meta"}` first line. Task
 * `DVdj7ZQdTCijqjU02ol-Dw` is the worked example: `maxRunTime` 5400 s, ran
 * 5443 s, resolved `failed`.
 */
export function isStreamedProfile(bytes: Uint8Array): boolean {
    // Only the first line is decoded: these artifacts run to 50 MB and the
    // answer is in the first few hundred bytes.
    const head = new TextDecoder().decode(bytes.subarray(0, 64 * 1024));
    const newline = head.indexOf('\n');
    if (newline < 0) {
        // Either one document (finished, or truncated mid-write) or a first
        // line longer than the window. Not the streamed shape as far as we can
        // tell, so it stays with the genuine read failures.
        return false;
    }
    // A single document with a trailing newline leaves this empty, and an
    // empty string starts with nothing, so the final test already rejects it.
    // There is deliberately no separate `rest === ''` guard: it reads as
    // load-bearing and decides nothing, and a mutation removing it could not
    // be distinguished from the original on 400,000 generated inputs.
    const rest = head.slice(newline + 1).trim();
    try {
        JSON.parse(head.slice(0, newline));
    } catch {
        // The first line is not a document on its own, so whatever is wrong
        // here is not "several documents concatenated".
        return false;
    }
    // What follows has to be another document. Trailing text that is not one —
    // a log line appended to a profile, say — is a different problem and
    // belongs with the genuine read failures.
    return rest.startsWith('{');
}

/** The marker table shape a Gecko profile's first thread has. */
export interface ProfileThread {
    stringArray?: string[];
    stackTable?: { frame?: number[]; prefix?: (number | null)[] };
    frameTable?: { func?: number[]; line?: (number | null)[] };
    funcTable?: { name?: number[]; fileName?: (number | null)[] };
    markers?: {
        length?: number;
        name?: number[];
        data?: ({
            type?: string;
            test?: string;
            name?: string;
            status?: string;
            message?: string;
            color?: string;
            /** The status that was expected, present only when it is not `status`. */
            expected?: string;
            /** On a `TestStatus` marker that is the result of a subtest, not a log line. */
            subtest?: string;
            /** How many results logged during a `Test` marker's run were unexpected. */
            unexpected_subtests?: number;
            /** The statuses the test is known to have, when `status` is one of them. */
            known_intermittent?: string;
            text?: string;
            signature?: string;
            minidump?: string;
            reason?: string;
        } | null)[];
        startTime?: number[];
        endTime?: number[];
        stack?: (number | null)[];
    };
}

/**
 * A marker's stack as text, innermost frame first: `name @ file:line`.
 *
 * The shape `try.html`'s stack colouring parses; its profile worker calls this
 * too. Leak reports carry their `— description @  0xaddr` inside the function
 * name, so they come out as that colouring expects too.
 */
export function resolveStack(stackIndex: number | null | undefined, thread: ProfileThread): string | null {
    const stackTable = thread.stackTable;
    const frameTable = thread.frameTable;
    const funcTable = thread.funcTable;
    const strings = thread.stringArray ?? [];
    if (
        stackIndex === null ||
        stackIndex === undefined ||
        stackTable?.frame === undefined ||
        frameTable?.func === undefined ||
        funcTable?.name === undefined
    ) {
        return null;
    }
    const frames: string[] = [];
    let index: number | null | undefined = stackIndex;
    while (index !== null && index !== undefined && index >= 0) {
        const frame: number = stackTable.frame[index]!;
        const func: number = frameTable.func[frame]!;
        let text = strings[funcTable.name[func]!] || '?';
        const fileIndex = funcTable.fileName?.[func];
        const file = fileIndex === null || fileIndex === undefined ? null : strings[fileIndex];
        if (file) {
            text += ` @ ${file}`;
            const line = frameTable.line?.[frame];
            if (line !== null && line !== undefined && line >= 0) {
                text += `:${line}`;
            }
        }
        frames.push(text);
        index = stackTable.prefix?.[index];
    }
    return frames.length > 0 ? frames.join('\n') : null;
}

/**
 * A marker whose id yielded no test path, and why.
 *
 * `kind` matters: a `Test` marker with a non-path id is usually an xpcshell
 * selftest name, while a `Crash` one is a crash the report cannot attribute.
 */
export interface DroppedMarker {
    kind: 'Test' | 'Crash';
    /** `''` when the marker named no test at all. */
    id: string;
    reason: TestPathDropReason;
    status: string;
    /** The minidump a dropped `Crash` marker named, if any. Always `null` for `Test`. */
    minidump: string | null;
}

/**
 * The `Test` marker statuses whose drop is worth recording.
 *
 * The xpcshell selftest job names every one of its passing tests with a bare
 * function name, so recording those drops would bury the ones that matter. Raw
 * statuses, before the `-PARALLEL`/`-SEQUENTIAL` suffixes are derived.
 */
const DROP_WORTH_REPORTING = new Set(['FAIL', 'TIMEOUT', 'CRASH', 'ERROR']);

/** A `Crash` marker, before it is matched to a test. */
interface CrashMarker {
    /** The test the crash was recorded against, as written in the marker. */
    testPath: string;
    start: number;
    signature: string | null;
    minidump: string | null;
    reason: string | null;
    /** Set once a run that ended `CRASH`, expected or not, has claimed it. */
    consumed: boolean;
}

/**
 * Extracts per-test outcomes from a job's resource-usage profile.
 *
 * Ported from `extractTestTimings()` (`profile-worker.js:112`) and the richer
 * copy in `old/try.html:955`. What it keeps from both:
 *
 * - **The `parallel` and `retry` text markers are ranges**, not flags. A test
 *   marker overlapping the `parallel` range ran in parallel; one overlapping
 *   `retry` was the harness's within-job rerun. That is where the
 *   `-PARALLEL`/`-SEQUENTIAL` suffix on a try push comes from — the aggregates
 *   get it from the generator, a push has to derive it.
 * - **The status and the message of a run are `runOutcome`'s**
 *   (`lib/model/run-status.ts`), which also leaves out a `SKIP` that gives no
 *   reason. The run's status lines, where a mochitest failure's messages are,
 *   come from there too.
 * - **The test path may be `manifest.toml:path/to/test.js`**, and only the part
 *   after the colon is the path the aggregates use. `lib/model/test-path.ts`
 *   owns that rule, for the worker of `try.html` too.
 * - **`Crash` markers that no test marker claims become synthetic `CRASH`
 *   entries** (`old/try.html:1042`). This is not an edge case. Measured on the
 *   five failed Linux mochitest jobs of try push 717fc67feaa071: four of them
 *   (`-gpu`, `-gpu-nofis`, `-gpu-swr`, `-gpu-swr-nofis`) had *every* `Test`
 *   marker at `PASS` or `SKIP` — `{SKIP: 9, PASS: 8}` in each — with the
 *   actual failures existing solely as four shutdown-hang `Crash` markers
 *   against tests that had already finished. Without this the command reports
 *   "no test-level failures found" for a push that plainly has them, which is
 *   what it did before this was ported.
 *
 *   The fifth job (`-xorig-2`) is the useful contrast: 767 passes, one real
 *   `FAIL`, and 27 crashes recorded against `.toml` manifests rather than
 *   tests. Those 27 are deliberately dropped by the path filter below —
 *   a manifest is not a test path and has nothing to join against central —
 *   so that job contributes its `FAIL` and nothing else. Pass `dropped` to get
 *   those discards reported rather than inferred from a missing row.
 */
export function parseTestMarkers(
    profile: unknown,
    job: MarkerJob,
    dropped: DroppedMarker[] = []
): TestTiming[] {
    const thread = (profile as { threads?: ProfileThread[] })?.threads?.[0];
    const markers = thread?.markers;
    const stringArray = thread?.stringArray;
    if (markers?.data === undefined || markers.name === undefined || stringArray === undefined) {
        return [];
    }
    const length = markers.length ?? markers.data.length;
    const startTime = markers.startTime ?? [];
    const endTime = markers.endTime ?? [];

    // Crash markers are collected first so a CRASH-status test marker can
    // claim the one inside its time range, leaving the unclaimed ones to
    // become synthetic entries below.
    const crashMarkers: CrashMarker[] = [];
    for (let i = 0; i < length; i++) {
        const data = markers.data[i];
        if (data?.type !== 'Crash' || data.test === undefined) {
            continue;
        }
        crashMarkers.push({
            testPath: data.test,
            start: startTime[i] ?? 0,
            signature: data.signature ?? null,
            minidump: data.minidump ?? null,
            reason: data.reason ?? null,
            consumed: false,
        });
    }

    const runs = indexRuns(thread!);
    const testStringId = stringArray.indexOf('test');
    const timings: TestTiming[] = [];

    for (let i = 0; i < length; i++) {
        if (markers.name[i] !== testStringId) {
            continue;
        }
        const data = markers.data[i];
        if (data?.type !== 'Test') {
            continue;
        }
        // The full ID keeps the `manifest.toml:` prefix, which is how the
        // `TestStatus` and `Crash` markers name the test; `path` is the
        // stripped form the aggregates use. Both are needed.
        const fullTestId = markerTestId(data);
        const path = markerTestPath(fullTestId);
        if (path === null) {
            const status = data.status ?? '';
            if (DROP_WORTH_REPORTING.has(status)) {
                dropped.push({
                    kind: 'Test',
                    id: fullTestId,
                    reason: describeTestPathDrop(fullTestId),
                    status,
                    minidump: null,
                });
            }
            continue;
        }
        const outcome = runOutcome(runs, i);
        if (outcome === null) {
            continue;
        }

        const start = startTime[i] ?? 0;
        const end = endTime[i] ?? 0;
        const { status } = outcome;
        let { message } = outcome;
        // All of the run's lines are kept, with the `profile uploaded in …`
        // notices partitioned out so no caller has to spot a URL in the list.
        const lines: MessageDetail[] = [];
        for (const line of outcome.lines) {
            const text = statusLineText(line);
            if (text !== null) {
                lines.push({
                    message: text,
                    status: line.name,
                    stack: resolveStack(markers.stack?.[line.marker], thread!),
                });
            }
        }
        const partitioned = partitionMarkerMessages(lines);
        const details = lines.filter((line) => uploadedProfileName(line.message) === null);
        let minidump: string | null = null;
        if (data.status === 'CRASH') {
            // Claim the crash marker inside this test's range, so it is not
            // also emitted as a synthetic entry below, even when the crash was
            // expected. Matched on the raw `data.test`, which still carries the
            // manifest prefix the path above had stripped.
            const matching = crashMarkers.find(
                (crash) =>
                    !crash.consumed &&
                    crash.testPath === fullTestId &&
                    crash.start >= start &&
                    crash.start <= end
            );
            if (matching !== undefined) {
                matching.consumed = true;
                if (status === 'CRASH') {
                    message ??= normalizeMessage(matching.signature);
                    minidump = matching.minidump;
                }
            }
        }

        timings.push({
            path,
            status,
            message,
            messages: partitioned.messages,
            profileFilenames: partitioned.profileFilenames,
            jobName: job.jobName,
            taskId: job.taskId,
            retryId: job.retryId,
            isRerun: outcome.isRerun,
            start,
            duration: end - start,
            minidump,
            details,
        });
    }

    // Crashes no test marker claimed. `old/try.html:1042`: these happen during
    // manifest teardown or shutdown, so the test they are recorded against has
    // usually already reported PASS. Dropping them loses the only evidence of
    // the failure — measured on push 717fc67feaa071, where four of the five
    // failing Linux jobs had no other evidence at all.
    for (const crash of crashMarkers) {
        if (crash.consumed) {
            continue;
        }
        // The marker's `test` can carry a manifest prefix and a " (finished)"
        // suffix, neither of which is part of the path the aggregates use.
        const path = normalizeTestPath(crash.testPath);
        if (path === null) {
            // A crash against a manifest: real, but with no path to join against
            // central. All of them are recorded, unlike the `Test` loop's.
            dropped.push({
                kind: 'Crash',
                id: crash.testPath,
                reason: describeTestPathDrop(crash.testPath),
                status: 'CRASH',
                minidump: crash.minidump,
            });
            continue;
        }
        timings.push({
            path,
            status: 'CRASH',
            message: normalizeMessage(crash.signature ?? crash.reason),
            // The harness uploads a per-test profile from a failure handler that
            // a crash never reaches.
            messages: [],
            profileFilenames: [],
            jobName: job.jobName,
            taskId: job.taskId,
            retryId: job.retryId,
            isRerun: false,
            start: crash.start,
            duration: 0,
            minidump: crash.minidump,
            details: [],
        });
    }

    return timings;
}