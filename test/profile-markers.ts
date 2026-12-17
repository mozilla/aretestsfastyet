/**
 * What `resourcemonitor.py` writes on the markers of a profile, for the profiles
 * the tests build by hand: `end_test` and `test_status` in mozilla-central's
 * `testing/mozbase/mozsystemmonitor/mozsystemmonitor/resourcemonitor.py`.
 *
 * A test that writes `{ status: 'FAIL' }` means a failure nobody expected. The
 * status rule reads that from `expected` and `color`, so the builders complete
 * a marker that has no colour with these. One that has a colour is left alone.
 */

type MarkerData = Record<string, unknown>;

const FAILING = new Set(['FAIL', 'TIMEOUT', 'CRASH', 'ERROR']);

/** The data of a `Test` marker: a failing status was not expected, a `PASS` was. */
export function testMarkerData(data: MarkerData): MarkerData {
    const status = data['status'];
    if (typeof status !== 'string' || status === '' || data['color'] !== undefined) {
        return data;
    }
    const expected = data['expected'] ?? (FAILING.has(status) ? 'PASS' : undefined);
    let color = 'green';
    if (status === 'SKIP' || status === 'TIMEOUT') {
        color = 'yellow';
    } else if (status === 'CRASH' || status === 'ERROR') {
        color = 'red';
    } else if (expected !== undefined && expected !== status) {
        color = 'orange';
    }
    return { ...data, ...(expected === undefined ? {} : { expected }), color };
}

/** The data of a `TestStatus` marker of this name: a `FAIL` was not expected, an `ERROR` is red. */
export function statusLineData(name: string, data: MarkerData): MarkerData {
    if (data['color'] !== undefined || (name !== 'FAIL' && name !== 'ERROR')) {
        return data;
    }
    return { ...data, color: name === 'FAIL' ? 'orange' : 'red' };
}
