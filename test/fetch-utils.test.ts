/** `fetch-utils.js`'s `getDataSource`, evaluated in jsdom at the URL of a deployment. */

import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { JSDOM } from 'jsdom';

const SCRIPT = readFileSync(new URL('../fetch-utils.js', import.meta.url), 'utf8');

function dataSourceAt(url: string): string {
    const dom = new JSDOM('', { url, runScripts: 'outside-only' });
    dom.window.eval(SCRIPT);
    return dom.window.eval('getDataSource()') as string;
}

test('a GitHub Pages site reads try, the live site central, and a page not on https its own files', () => {
    assert.equal(dataSourceAt('https://fqueze.github.io/aretestsfastyet/'), 'try');
    assert.equal(dataSourceAt('https://someone.github.io/aretestsfastyet/test.html?test=a'), 'try');
    assert.equal(dataSourceAt('https://tests.firefox.dev/'), 'central');
    // What tests.firefox.dev serves: the live site under its other address.
    assert.equal(dataSourceAt('https://mozilla.github.io/aretestsfastyet/'), 'central');
    // Not GitHub Pages hosts, though they look like one.
    assert.equal(dataSourceAt('https://notgithub.io/'), 'central');
    assert.equal(dataSourceAt('https://someone.github.io.example.org/'), 'central');
    assert.equal(dataSourceAt('http://localhost:8000/'), 'local');
});

test('?data-source= wins over the host', () => {
    assert.equal(dataSourceAt('https://someone.github.io/aretestsfastyet/?data-source=central'), 'central');
});
