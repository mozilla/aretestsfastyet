/**
 * The profile worker: one job's resource-usage profile in, one row per test run
 * out.
 *
 * Its own esbuild entry point, like `site/try-flakiness-worker.ts` and for the
 * reason given there, so the rules `lib/` owns are imported instead of copied.
 * What is left here is what only the page does: a row for a `Text` marker, the
 * `allMessages` of a row, and a row for a crash recorded against a manifest.
 */

import { indexRuns, markerTestId, runOutcome, statusLineText } from '../lib/model/run-status.ts';
import { type ProfileThread, resolveStack } from '../lib/model/test-markers.ts';
import { markerTestPath, normalizeTestPath, stripManifestPrefix } from '../lib/model/test-path.ts';
import { wptRepoPath } from '../lib/model/wpt-path.ts';
import type { Timing, TimingMessage } from './try-view.ts';

/** What the main thread posts in. */
export interface ProfileRequest {
    id: number;
    /** The raw bytes of one profile, transferred. */
    buffer: ArrayBuffer;
    jobName: string;
    taskId: string;
    retryId: number;
}

/** What the worker posts back. A profile it cannot read has no timings. */
export interface ProfileResponse {
    id: number;
    timings: Timing[];
    error?: string;
}

/** A row before the job is named on it. */
export type ProfileTiming = Omit<Timing, 'jobName' | 'taskId' | 'retryId'>;

/** As much of a profile as the worker reads. */
interface Profile {
    meta: { startTime: number };
    threads?: ProfileThread[];
}

interface CrashMarker {
    testPath: string;
    startTime: number;
    signature: string | null;
    minidump: string | null;
    /** A run that ended `CRASH`, expected or not, has claimed it. */
    consumed: boolean;
}

/** The rows of one profile. Exported for the tests; touches no worker global. */
export function extractTestTimings(input: unknown): ProfileTiming[] {
    const profile = input as Profile | null | undefined;
    const thread = profile?.threads?.[0];
    if (!profile || !thread) {
        return [];
    }
    const { markers, stringArray } = thread;
    if (!markers?.data || !markers?.name || !stringArray) {
        return [];
    }
    const length = markers.length!;
    const markerName = markers.name;
    const markerData = markers.data;
    const startOf = (i: number): number => markers.startTime![i]!;
    const endOf = (i: number): number => markers.endTime![i]!;

    const crashMarkers: CrashMarker[] = [];
    for (let i = 0; i < length; i++) {
        const data = markerData[i];
        if (data?.type === 'Crash' && data.test) {
            crashMarkers.push({
                testPath: data.test,
                startTime: startOf(i),
                signature: data.signature || null,
                minidump: data.minidump || null,
                consumed: false,
            });
        }
    }

    const runs = indexRuns(thread);
    const testStringId = stringArray.indexOf('test');
    const timings: ProfileTiming[] = [];

    for (let i = 0; i < length; i++) {
        if (markerName[i] !== testStringId) {
            continue;
        }
        const data = markerData[i];
        if (!data) {
            continue;
        }

        let path: string | null;
        // As the `TestStatus` and `Crash` markers name the test.
        let fullTestId = '';
        let status = 'UNKNOWN';
        let message: string | null = null;
        let isRetry = false;
        const allMessages: TimingMessage[] = [];

        if (data.type === 'Test') {
            fullTestId = markerTestId(data);
            path = markerTestPath(fullTestId);
            const outcome = path === null ? null : runOutcome(runs, i);
            if (outcome === null) {
                continue;
            }
            ({ status, message, isRerun: isRetry } = outcome);
            for (const line of outcome.lines) {
                const text = statusLineText(line);
                if (text === null) {
                    continue;
                }
                const entry: TimingMessage = { message: text, status: line.name };
                const stack = markers.stack ? resolveStack(markers.stack[line.marker], thread) : null;
                if (stack) {
                    entry.stack = stack;
                }
                allMessages.push(entry);
            }
        } else if (data.type === 'Text') {
            if (data.text?.startsWith('replaying full log for ')) {
                continue;
            }
            path = normalizeTestPath(data.text);
        } else {
            continue;
        }
        if (path === null) {
            continue;
        }

        const timing: ProfileTiming = {
            path,
            duration: endOf(i) - startOf(i),
            status,
            timestamp: profile.meta.startTime + startOf(i),
            allMessages,
        };
        if (isRetry) {
            timing.isRetry = true;
        }
        if (message) {
            timing.message = message;
        }

        // A crash the metadata expects is claimed too, and says nothing on its row.
        if (data.status === 'CRASH') {
            const matchingCrash = crashMarkers.find(
                (crash) =>
                    crash.testPath === fullTestId &&
                    crash.startTime >= startOf(i) &&
                    crash.startTime <= endOf(i)
            );
            if (matchingCrash) {
                matchingCrash.consumed = true;
                if (status === 'CRASH' && matchingCrash.signature) {
                    timing.crashSignature = matchingCrash.signature;
                }
                if (status === 'CRASH' && matchingCrash.minidump) {
                    timing.minidump = matchingCrash.minidump;
                }
            }
        }

        timings.push(timing);
    }

    // A crash no running test claimed, eg. during the teardown of a manifest, gets
    // a row of its own: the log fallback only runs for a job with no blamed
    // failure. The file filter is not applied, so a crash recorded against a
    // manifest keeps its row, where `parseTestMarkers` drops it.
    for (const crash of crashMarkers) {
        if (crash.consumed) {
            continue;
        }
        const timing: ProfileTiming = {
            // A wpt crash names its test by URL, like the Test marker it missed.
            path: wptRepoPath(crash.testPath) ?? stripManifestPrefix(crash.testPath),
            duration: 0,
            status: 'CRASH',
            timestamp: profile.meta.startTime + crash.startTime,
            allMessages: [],
        };
        if (crash.signature) {
            timing.crashSignature = crash.signature;
            timing.message = crash.signature;
        }
        if (crash.minidump) {
            timing.minidump = crash.minidump;
        }
        timings.push(timing);
    }
    return timings;
}

// `self` does not exist under Node, where the tests import `extractTestTimings`.
if (typeof self !== 'undefined') {
    self.onmessage = (event: MessageEvent<ProfileRequest>): void => {
        const { id, buffer, jobName, taskId, retryId } = event.data;
        try {
            const json = new TextDecoder().decode(buffer);
            const timings = extractTestTimings(JSON.parse(json)).map((timing) => ({
                ...timing,
                jobName,
                taskId,
                retryId,
            }));
            const response: ProfileResponse = { id, timings };
            self.postMessage(response);
        } catch (error) {
            const response: ProfileResponse = {
                id,
                timings: [],
                error: error instanceof Error ? error.message : String(error),
            };
            self.postMessage(response);
        }
    };
}
