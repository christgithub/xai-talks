'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { after, before, test } = require('node:test');
const { createApp, loadQueries } = require('./server');

const queries = loadQueries();
const calls = [];
let canViewShap = 0;
const connect = async () => ({
  async execute(query, params) {
    calls.push([query, params]);
    if (query === queries.participant_login) {
      return [[{
        id: 7,
        password: crypto.createHash('sha256').update('test-password').digest('hex'),
        can_view_shap_explanations: canViewShap
      }]];
    }
    if (query === queries.participant_permissions) return [[{ can_view_shap_explanations: canViewShap }]];
    if (query === queries.predictions) return [[{
      row_index: 0, predicted_class: 'a', actual_class: 'b',
      prediction_probabilities: '[0.5]', global_feature_importance: null,
      shap_explanation: '{"value":1}'
    }]];
    if (query === queries.get_trust_levels) return [[{
      userid: 7, prediction_number: 2, rating: 4, timestamp: '2026-01-02 12:00:00'
    }]];
    return [{}];
  },
  async end() {}
});

let server;
let base;
let cookie;

before(async () => {
  server = createApp({ connect, secret: 'test-secret' }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => server.close(resolve)));

async function request(url, options = {}) {
  return fetch(base + url, {
    redirect: 'manual',
    ...options,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...options.headers }
  });
}

test('public assets are available and private files are not', async () => {
  for (const url of ['/api/', '/api/styles.css', '/api/login.js', '/api/app.js', '/api/assets/charts/shap_0.png']) {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    await response.arrayBuffer();
  }
  for (const url of ['/api/http/server.js', '/api/http/queries.sql', '/api/secrets/mysql_password', '/api/assets/charts/%2e%2e/server.js']) {
    assert.equal((await request(url)).status, 404, url);
  }
  assert.equal((await request('/api/predictions.html')).status, 302);
  assert.equal((await request('/api/predictions')).status, 401);
});

test('login, permission checks, ratings, and logout', async () => {
  const login = await request('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participant_id: 7, password: 'test-password' })
  });
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { participant_id: 7 });
  const setCookies = login.headers.get('set-cookie');
  cookie = setCookies.split(/, (?=[^;,]+=)/).map(value => value.split(';')[0]).join('; ');
  assert.deepEqual(calls.slice(0, 2), [
    [queries.participant_login, [7]], [queries.update_last_accessed, [7]]
  ]);
  assert.equal((await request('/api/predictions.html')).status, 200);
  let predictions = await (await request('/api/predictions')).json();
  assert.equal(Object.hasOwn(predictions[0], 'shap_explanation'), false);
  assert.deepEqual(predictions[0].prediction_probabilities, [0.5]);
  canViewShap = 1;
  predictions = await (await request('/api/predictions')).json();
  assert.deepEqual(predictions[0].shap_explanation, { value: 1 });
  assert.deepEqual(await (await request('/api/session')).json(), {
    participant_id: 7, can_view_shap_explanations: true
  });
  const rating = await request('/api/trust-levels', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prediction_number: 2, rating: 4 })
  });
  assert.deepEqual(await rating.json(), { userid: 7, prediction_number: 2, rating: 4 });
  assert.ok(calls.some(([query, params]) => query === queries.save_trust_level && params.join(',') === '7,2,4'));
  assert.equal((await request('/api/trust-levels/8')).status, 403);
  assert.deepEqual(await (await request('/api/trust-levels/7')).json(), [{
    userid: 7, prediction_number: 2, rating: 4, timestamp: '2026-01-02T12:00:00'
  }]);
  const logout = await request('/api/logout', { method: 'POST' });
  assert.equal(logout.status, 200);
  cookie = undefined;
  assert.equal((await request('/api/predictions')).status, 401);
});

test('database failures return an error', async () => {
  const failing = createApp({ connect: async () => { throw new Error('test failure'); }, secret: 'test-secret' });
  const instance = failing.listen(0, '127.0.0.1');
  await new Promise(resolve => instance.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${instance.address().port}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participant_id: 7, password: 'test-password' })
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Database error' });
  } finally {
    await new Promise(resolve => instance.close(resolve));
  }
});
