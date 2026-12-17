/**
 * Deriving a test path from a profile marker's test id, for both front-ends.
 *
 * A marker names the test the way the harness does: optionally prefixed
 * `<manifest>.toml:`, optionally suffixed `" (finished)"`, and sometimes not a
 * test path at all — a manifest, an xpcshell selftest name, a range marker's text.
 */

import { isWptPath, isWptTestPath, wptRepoPath } from './wpt-path.ts';

/** Why an id yielded no test path. */
export type TestPathDropReason = 'no-id' | 'not-a-test-path';

/**
 * A leading `<manifest>.toml:` / `<manifest>.ini:` prefix.
 *
 * Anchored on the manifest extension, not on the first colon: `http://host:8888/
 * x.html` and `C:/builds/x.js` otherwise lose their head and still end in a test
 * extension, so they come out corrupted rather than dropped. The manifest part
 * must allow `/`; the markers spell it as a full path.
 */
const MANIFEST_PREFIX = /^[^:]+\.(?:toml|ini):/;

/**
 * The marker id with its manifest prefix and `" (finished)"` suffix removed.
 *
 * Split from `isTestFilePath` because the front-ends differ on the filter — the
 * page keeps a crash recorded against a manifest, the CLI drops it — but must not
 * differ on the strip.
 */
export function stripManifestPrefix(id: string): string {
    return id.replace(MANIFEST_PREFIX, '').replace(/\s+\(finished\)$/, '').trim();
}

/**
 * Whether a path names a test file, by its extension.
 *
 * For what is not known to be a test: the id of a `Crash` marker, which can be a
 * manifest, the text of a `Text` marker, a path typed by a reader.
 */
export function isTestFilePath(path: string): boolean {
    if (isWptPath(path)) {
        return isWptTestPath(path);
    }
    return /\.(js|html|xhtml|xml)$/.test(path);
}

/** A test id as a repository path: a wpt id is a URL, "/dom/foo.html?variant". */
function repoPathOf(id: string): string {
    return wptRepoPath(id) ?? stripManifestPrefix(id);
}

/** The path the aggregates use, from a marker's test id, or `null`. */
export function normalizeTestPath(id: string | null | undefined): string | null {
    if (id === null || id === undefined || id === '') {
        return null;
    }
    const path = repoPathOf(id);
    return isTestFilePath(path) ? path : null;
}

/** The path of a file, whatever its extension, with the variant of the test if any. */
const TEST_FILE_PATH = /^[^?#]*\/[^/?#]+\.\w+(?:[?#].*)?$/;

/**
 * The path of the test a `Test` marker is a run of, or `null`.
 *
 * As mozilla-central's `testing/timings/profile-worker.js` decides: the id of a
 * test is the path of a file. The name of a selftest function, a directory and
 * the id of a pytest test (`a/test_x.py::test_y[z]`) are not.
 */
export function markerTestPath(id: string | null | undefined): string | null {
    if (id === null || id === undefined || id === '') {
        return null;
    }
    const path = repoPathOf(id);
    return TEST_FILE_PATH.test(path) ? path : null;
}

/** Why `normalizeTestPath` returned `null` for this id. */
export function describeTestPathDrop(id: string | null | undefined): TestPathDropReason {
    return id === null || id === undefined || id === '' ? 'no-id' : 'not-a-test-path';
}
