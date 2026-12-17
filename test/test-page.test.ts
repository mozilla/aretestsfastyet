/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/** `site/test.ts`, the Test Info page, started in jsdom on a web-platform-test. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { type Harness, fixture, setupPage } from './dom-harness.ts';
import { issuesFromBucket, withRenamedTests } from './wpt-fixture.ts';
import type { BucketFile } from '../lib/formats/buckets.ts';
import { start } from '../site/test.ts';
import { testPageUrl } from '../site/test-link.ts';

const WPT = fixture<BucketFile>('wpt-00.json');

const WPT_DIR = 'testing/web-platform/tests/';
const COOP_TEST = `${WPT_DIR}html/cross-origin-opener-policy/resource-popup.https.html`;

const ORIGIN = 'https://tests.firefox.dev/';

interface Logged {
    errors: unknown[][];
    warnings: unknown[][];
}

/** Starts the page at a URL, recording `console.error` and `console.warn` meanwhile. */
async function load(url: string, files: Record<string, unknown>): Promise<{ page: Harness; logged: Logged }> {
    const page = setupPage({ page: 'test', url, files });
    const logged: Logged = { errors: [], warnings: [] };
    const { error, warn } = console;
    console.error = (...args: unknown[]): void => void logged.errors.push(args);
    console.warn = (...args: unknown[]): void => void logged.warnings.push(args);
    try {
        await start();
    } finally {
        console.error = error;
        console.warn = warn;
    }
    return { page, logged };
}

function urlOf(testPath: string): string {
    return `${ORIGIN}test.html?test=${encodeURIComponent(testPath)}`;
}

/** An issue row's parts as text: its count, its badge, its message. */
function cellsOf(row: HTMLElement): string[] {
    return [...row.children].map((cell) => cell.textContent ?? '');
}

/** The lines of a run table, each as its cells' text. */
function runLines(container: Element): string[][] {
    return [...container.querySelectorAll('.issue-runs tr')].map((line) =>
        [...line.children].map((cell) => cell.textContent ?? '')
    );
}

/** A test's page drawn whole. */
function assertHealthy(page: Harness, logged: Logged, message: string): void {
    assert.deepEqual(logged.errors, [], `${message}: nothing logged as an error`);
    assert.deepEqual(logged.warnings, [], `${message}: nothing logged as a warning`);
    assert.equal(page.content.querySelectorAll('.summary-stat').length, 6, message);
    assert.notEqual(page.content.querySelector('.job-table'), null, message);
    for (const line of page.content.querySelectorAll<HTMLElement>('.status-line')) {
        assert.equal(line.style.color, '', `${message}: the status line is not an error`);
        assert.doesNotMatch(line.textContent ?? '', /error|not found/i, message);
    }
}

// --- a test ---------------------------------------------------------------

test('a wpt test is read from the wpt bucket', async () => {
    const { page, logged } = await load(urlOf(COOP_TEST), { 'wpt-00.json': WPT });
    try {
        // The wpt bucket, though the name ends in `.html`.
        assert.deepEqual(page.requested, ['wpt-00.json']);
        assertHealthy(page, logged, COOP_TEST);
        assert.equal(page.content.querySelector('.harness-badge')!.textContent, 'WPT');
    } finally {
        page.restore();
    }
});

test('a test of another harness is read from its own bucket, under its label', async () => {
    const cases: [string, string][] = [
        ['xpcshell-00.json', 'XPCShell'],
        ['mochitest-00.json', 'Mochitest'],
    ];
    for (const [filename, label] of cases) {
        const bucket = fixture<BucketFile>(filename);
        const testPath = `${bucket.tables.testPaths[bucket.testInfo.testPathIds[0]!]}/${bucket.tables.testNames[bucket.testInfo.testNameIds[0]!]}`;
        const { page, logged } = await load(urlOf(testPath), { [filename]: bucket });
        try {
            assert.deepEqual(page.requested, [filename], testPath);
            assert.equal(page.content.querySelector('.harness-badge')!.textContent, label);
            assertHealthy(page, logged, testPath);
        } finally {
            page.restore();
        }
    }
});

test('an issue opens to its runs: the date, the job linked to its task, and the links out', async () => {
    const { page } = await load(urlOf(COOP_TEST), { 'wpt-00.json': WPT });
    try {
        const issue = page.content.querySelector<HTMLElement>('#issue-details-section .issue-item')!;
        assert.deepEqual(cellsOf(issue), ['2', 'TIMEOUT', 'Test exceeded time limit']);
        issue.click();
        const runs = page.content.querySelector('#issue-0-runs')!;
        assert.deepEqual(runLines(runs.parentElement!).slice(0, 2), [
            ['2026-11-22', 'test-linux2404-64/debug-web-platform-tests-nofis-33', 'View: Profile Job'],
            ['2026-11-21', 'test-linux2404-64/debug-web-platform-tests-nofis-32', 'View: Profile Job'],
        ]);

        // The task's page, its profile searched for this test, its Treeherder job.
        const [first] = runs.querySelectorAll('tr');
        const links = [...first!.querySelectorAll('a')].map((a) => a.getAttribute('href'));
        assert.deepEqual(links, [
            'task.html?task=CLry8KtFR-eAY4VGehyChQ.0' +
                '&test=testing%2Fweb-platform%2Ftests%2Fhtml%2Fcross-origin-opener-policy%2Fresource-popup.https.html',
            'https://profiler.firefox.com/from-url/' +
                'https%3A%2F%2Ffirefox-ci-tc.services.mozilla.com%2Fapi%2Fqueue%2Fv1%2Ftask%2F' +
                'CLry8KtFR-eAY4VGehyChQ%2Fruns%2F0%2Fartifacts%2Fpublic%2Fprofile_run-task-resource-usage.json' +
                '?profileName=test-linux2404-64%2Fdebug-web-platform-tests-nofis-33%20(CLry8KtFR-eAY4VGehyChQ.0)' +
                '&markerSearch=resource-popup.https.html',
            'https://treeherder.mozilla.org/jobs?repo=mozilla-central' +
                '&selectedTaskRun=CLry8KtFR-eAY4VGehyChQ.0' +
                '&revision=254865aba31f7e1570dc915e5821972b2464fe6f',
        ]);
    } finally {
        page.restore();
    }
});

// --- a variant ---------------------------------------------------------------

const VARIANT = '?url=/common/blank.html&x=1#frag';
const VARIANT_TEST = `${COOP_TEST}${VARIANT}`;

test('a wpt variant is a test like another, and its ? # & = and / survive the link into the page', async () => {
    // `withDevParams` inserts before a `#`, and must not take the variant's for one.
    const linking = setupPage({ page: 'test', url: `${ORIGIN}tests.html?data-source=local` });
    let href: string;
    try {
        href = testPageUrl(VARIANT_TEST);
    } finally {
        linking.restore();
    }
    assert.equal(
        href,
        'test.html?test=testing%2Fweb-platform%2Ftests%2Fhtml%2Fcross-origin-opener-policy%2F' +
            'resource-popup.https.html%3Furl%3D%2Fcommon%2Fblank.html%26x%3D1%23frag' +
            '&data-source=local'
    );

    const renamed = new Map([[COOP_TEST, VARIANT_TEST]]);
    const { page, logged } = await load(new URL(href, ORIGIN).href, {
        // `08` is where the path with its variant hashes to.
        'wpt-08.json': withRenamedTests(WPT, renamed),
    });
    try {
        assert.deepEqual(page.requested, ['wpt-08.json']);
        assertHealthy(page, logged, VARIANT_TEST);
        assert.equal(page.window.__testState!()!.testPath, VARIANT_TEST);

        // The name keeps the variant, as the test's markers do.
        const name = `resource-popup.https.html${VARIANT}`;
        assert.equal(page.content.querySelector('h1')!.firstChild!.textContent, name);
        assert.equal(page.document.title, `${name} - Test Info`);
        // Five folders and the test: the `/` of the variant made no sixth.
        const folders = [...page.content.querySelectorAll('.path-segment')];
        assert.deepEqual(
            folders.map((link) => link.textContent),
            ['testing', 'web-platform', 'tests', 'html', 'cross-origin-opener-policy']
        );
        assert.equal(
            folders.at(-1)!.getAttribute('href'),
            'tests.html?path=testing%2Fweb-platform%2Ftests%2Fhtml%2Fcross-origin-opener-policy'
        );
        // Searchfox has the file, not the variant.
        const file = page.content.querySelector('.path-file')!;
        assert.equal(file.textContent, name);
        assert.equal(
            file.getAttribute('href'),
            `https://searchfox.org/mozilla-central/source/${COOP_TEST}`
        );
        assert.equal(page.content.querySelector('.test-path-line')!.textContent, `${VARIANT_TEST}📋 Copy`);

        // The links out of the page carry the variant whole.
        page.content.querySelector<HTMLElement>('#issue-details-section .issue-item')!.click();
        const [task, profile] = [...page.content.querySelectorAll('#issue-0-runs a')].map((a) =>
            a.getAttribute('href')!
        );
        assert.equal(new URLSearchParams(task!.slice(task!.indexOf('?'))).get('test'), VARIANT_TEST);
        assert.equal(new URLSearchParams(task!.slice(task!.indexOf('?'))).get('data-source'), 'local');
        assert.ok(
            profile!.endsWith(
                '&markerSearch=resource-popup.https.html%3Furl%3D%2Fcommon%2Fblank.html%26x%3D1%23frag'
            ),
            profile
        );
    } finally {
        page.restore();
    }
});

test('a wpt file whose tests all have a variant is searched for, as any path that is not a test', async () => {
    const renamed = withRenamedTests(
        WPT,
        new Map([
            [COOP_TEST, `${COOP_TEST}?a`],
            [
                `${WPT_DIR}device-bound-session-credentials/refresh-does-not-send-challenge.https.html`,
                `${COOP_TEST}?b`,
            ],
        ])
    );
    const { page, logged } = await load(urlOf(COOP_TEST), {
        'wpt-00.json': renamed,
        'wpt-issues.json': issuesFromBucket(renamed),
    });
    try {
        // Its bucket has no test of that name, so the list of every test is read.
        assert.deepEqual(page.requested, [
            'wpt-00.json',
            'xpcshell-issues.json',
            'mochitest-issues.json',
            'wpt-issues.json',
        ]);
        assert.deepEqual(logged.errors, []);
        assert.equal(page.content.querySelector('.job-table'), null);
        assert.equal(page.content.querySelector('h1')!.textContent, 'Test Info');
        // Not the test of the page started before this one.
        assert.equal(page.window.__testState!(), null);
        assert.equal(page.content.querySelector<HTMLInputElement>('#test-input')!.value, COOP_TEST);
        assert.deepEqual(
            [...page.content.querySelectorAll('.ac-item')].map((item) => item.textContent),
            [`${COOP_TEST}?a`, `${COOP_TEST}?b`]
        );
    } finally {
        page.restore();
    }
});
