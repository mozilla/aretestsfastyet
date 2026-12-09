/**
 * The wpt files the fixtures do not have: a `wpt-issues.json`, and tests that
 * are variants of one file.
 *
 * The generator's wpt support is not published yet, so `tools/make-fixtures.ts`
 * cuts the wpt fixtures from one bucket of one push — whose 12 tests include no
 * two variants of a file, and which comes with no issues file. Both are made
 * here from that bucket, by moving what it holds rather than by inventing
 * results: the issues file counts the bucket's own runs, and a variant is one
 * of its tests renamed.
 */

import assert from 'node:assert/strict';

import type { BucketFile } from '../lib/formats/buckets.ts';
import type { IssuesFile } from '../lib/formats/issues.ts';
import type { CountsStatusGroup } from '../lib/formats/status-group.ts';

type BucketGroup = NonNullable<BucketFile['testRuns'][number][number]>;

/** A status group's runs, row by row: what the issues file keeps of it. */
function countsOf(group: BucketGroup): number[] {
    if ('durations' in group && group.durations !== undefined) {
        return group.durations.map((runs) => runs.length);
    }
    if ('taskIdIds' in group && group.taskIdIds !== undefined) {
        return group.taskIdIds.map((tasks) => tasks.length);
    }
    assert.ok('counts' in group && Array.isArray(group.counts), 'a status group of an unknown shape');
    return group.counts;
}

/**
 * The issues file of the tests a bucket holds: the same runs on the same days,
 * counted, without their tasks or their jobs — as the generator writes
 * `{harness}-issues.json`.
 */
export function issuesFromBucket(bucket: BucketFile): IssuesFile {
    const { testPaths, testNames, statuses, messages, crashSignatures, components } = bucket.tables;
    return {
        metadata: bucket.metadata,
        tables: { testPaths, testNames, statuses, messages, crashSignatures, components },
        testInfo: bucket.testInfo,
        testRuns: bucket.testRuns.map((groups) =>
            groups.map((group): CountsStatusGroup | null => {
                if (group === null) {
                    return null;
                }
                const counted: CountsStatusGroup = { days: group.days, counts: countsOf(group) };
                if (group.messageIds !== undefined) {
                    counted.messageIds = group.messageIds;
                }
                if (group.crashSignatureIds !== undefined) {
                    counted.crashSignatureIds = group.crashSignatureIds;
                }
                return counted;
            })
        ),
    };
}

/** What every family of file has: a test's path, as a directory and a name. */
interface Named {
    tables: { testPaths: string[]; testNames: string[] };
    testInfo: { testPathIds: number[]; testNameIds: number[] };
}

/**
 * A copy of a file with some tests renamed, full path to full path — which is
 * how a test of the fixture becomes a variant of another's file.
 */
export function withRenamedTests<T extends Named>(file: T, renames: ReadonlyMap<string, string>): T {
    const copy = structuredClone(file);
    const { tables, testInfo } = copy;
    const idOf = (table: string[], value: string): number => {
        const found = table.indexOf(value);
        return found === -1 ? table.push(value) - 1 : found;
    };
    for (let testId = 0; testId < testInfo.testPathIds.length; testId++) {
        const directory = tables.testPaths[testInfo.testPathIds[testId]!];
        const path = `${directory}/${tables.testNames[testInfo.testNameIds[testId]!]}`;
        const to = renames.get(path);
        if (to === undefined) {
            continue;
        }
        // Before the variant: it can hold a `/`.
        const slash = to.lastIndexOf('/', to.search(/[?#]|$/));
        testInfo.testPathIds[testId] = idOf(tables.testPaths, to.slice(0, slash));
        testInfo.testNameIds[testId] = idOf(tables.testNames, to.slice(slash + 1));
    }
    return copy;
}
