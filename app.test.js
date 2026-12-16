'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const elements = new Map();
const document = {
    getElementById(id) {
        if (!elements.has(id)) elements.set(id, { addEventListener() {} });
        return elements.get(id);
    },
    createElement() {
        return {
            set textContent(value) {
                this.innerHTML = value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            }
        };
    }
};
const context = vm.createContext({
    document,
    fetch: () => new Promise(() => {}),
    window: { addEventListener() {} },
    localStorage: { getItem: () => null }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), context);

test('prediction values and tooltips use two decimals without inventing missing values', () => {
    assert.equal(context.formatNumber(1.235), '1.24');
    assert.equal(context.formatNumber('2'), '2.00');
    for (const value of [null, undefined, '', 'not a number', Infinity]) {
        assert.equal(context.formatNumber(value), '—');
    }
    const features = context.renderGlobalImportance([{ feature: 'Fwd IAT Mean', feature_value: 1.235 }]);
    assert.match(features, /title="Row feature value: 1\.24"/);
    assert.match(features, /class="importance-value">1\.24</);
    assert.match(features, /class="importance-value">—</);
    const contributors = context.renderFeatureList([
        { feature: 'Feature', feature_value: 4, shap_value: 0.125 }
    ], true);
    assert.match(contributors, /title="Feature value: 4\.00"/);
    assert.match(contributors, /\+0\.13/);
    assert.equal(context.formatNumber(-0.25), '-0.25');
});

test('flow feature labels display units while values use original names', () => {
    const expected = [
        ['Fwd IAT Mean', 'Fwd IAT Mean'],
        ['Flow IAT Mean', 'Flow IAT Mean (µs)'],
        ['Fwd IAT Max', 'Fwd IAT Max (µs)'],
        ['Flow Packets/s', 'Flow Packets/s (packets/s)'],
        ['Bwd Packets/s', 'Bwd Packets/s (packets/s)'],
        ['Flow IAT Max', 'Flow IAT Max (µs)'],
        ['Flow Bytes/s', 'Flow Bytes/s (bytes/s)'],
        ['Init_Win_bytes_backward', 'Init_Win_bytes_backward (bytes)'],
        ['Flow Duration', 'Flow Duration (µs)'],
        ['Fwd Packets/s', 'Fwd Packets/s (packets/s)']
    ];
    const features = expected.map(([feature], index) => ({feature, feature_value: index}));
    const html = context.renderGlobalImportance(features);
    const rows = [...html.matchAll(/<span class="feature-name">([^<]+)<\/span>\s*<span class="importance-value">([^<]+)<\/span>/g)];
    assert.deepEqual(rows.map(([, label, value]) => [label, value]),
        expected.map(([, label], index) => [label, index.toFixed(2)]));
});
