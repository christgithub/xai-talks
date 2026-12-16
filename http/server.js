'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const cookieSession = require('cookie-session');
const express = require('express');
const mysql = require('mysql2/promise');

const apiDir = path.resolve(__dirname, '..');
const queryNames = new Set([
  'participant_permissions', 'predictions', 'participant_login',
  'update_last_accessed', 'save_trust_level', 'get_trust_levels'
]);

function loadQueries() {
  const contents = fs.readFileSync(path.join(__dirname, 'queries.sql'), 'utf8');
  const markers = [...contents.matchAll(/^-- name: ([a-z_]+)[ \t]*$/gm)];
  if (!markers.length || contents.slice(0, markers[0].index).trim()) {
    throw new Error('Invalid SQL query file');
  }
  const queries = Object.create(null);
  for (let i = 0; i < markers.length; i++) {
    const marker = markers[i];
    const name = marker[1];
    const query = contents.slice(marker.index + marker[0].length, markers[i + 1]?.index).trim();
    if (Object.hasOwn(queries, name) || !query) {
      throw new Error(`Duplicate or empty SQL query: ${name}`);
    }
    queries[name] = query.replace(/%s/g, '?');
  }
  if (Object.keys(queries).length !== queryNames.size ||
      Object.keys(queries).some(name => !queryNames.has(name))) {
    throw new Error('SQL query file does not contain the expected query names');
  }
  return queries;
}

const queries = loadQueries();

function readSetting(name) {
  const file = process.env[`MYSQL_${name}_FILE`] ??
    path.join(apiDir, 'secrets', `mysql_${name.toLowerCase()}`);
  const value = fs.readFileSync(file, 'utf8').replace(/[\r\n]+$/, '');
  if (!value.trim()) throw new Error(`MYSQL_${name}_FILE must point to a nonempty credential file`);
  return value;
}

function sessionSecret() {
  const value = process.env.API_SESSION_SECRET ??
    fs.readFileSync(process.env.API_SESSION_SECRET_FILE ??
      path.join(apiDir, 'secrets', 'api_session_secret'), 'utf8').trim();
  if (!value.trim()) throw new Error('API session secret must not be empty');
  return value;
}

function getConnection() {
  const port = Number(process.env.MYSQL_PORT ?? '3306');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MYSQL_PORT');
  return mysql.createConnection({
    host: process.env.MYSQL_HOST ?? readSetting('HOST'),
    port,
    database: process.env.MYSQL_DATABASE ?? readSetting('DATABASE'),
    user: process.env.MYSQL_USER ?? readSetting('USER'),
    password: process.env.MYSQL_PASSWORD ?? readSetting('PASSWORD'),
    charset: 'utf8mb4',
    dateStrings: true
  });
}

function integer(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null;
  if (typeof value !== 'string' || !/^[+-]?\d+$/.test(value.trim())) return null;
  const result = Number(value.trim());
  return Number.isSafeInteger(result) ? result : null;
}

function decodeJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return fallback;
  }
}

function createApp({ connect = getConnection, secret = sessionSecret() } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json());
  app.use(cookieSession({
    name: 'node_session',
    keys: [secret],
    httpOnly: true,
    sameSite: 'lax',
    secure: true
  }));
  const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const authenticated = (req, res, next) => {
    if (req.session.participant_id == null) return res.status(401).json({ error: 'Not authenticated' });
    next();
  };

  const canViewShap = asyncRoute(async (req, res, next) => {
  if (req.session.participant_id == null) {
    return res.sendStatus(404);
  }

  const allowed = await withConnection(async connection => {
    const [rows] = await connection.execute(
      queries.participant_permissions,
      [req.session.participant_id]
    );
    return Boolean(rows[0]?.can_view_shap_explanations);
  });

  if (!allowed) return res.sendStatus(404);
  next();
});

  const withConnection = async callback => {
    const connection = await connect();
    try {
      return await callback(connection);
    } finally {
      await connection.end();
    }
  };
  const sendPage = (res, filename) => res.sendFile(path.join(apiDir, 'public', filename));

  app.get('/app.js', (req, res) => res.sendFile(path.join(apiDir, 'app.js')));
  app.get('/', (req, res) => res.redirect('/api/'));
  app.get('/api/', (req, res) => sendPage(res, req.session.participant_id == null ? 'index.html' : 'predictions.html'));
  app.get('/api/predictions.html', (req, res) => {
    if (req.session.participant_id == null) return res.redirect(302, '/api/');
    return sendPage(res, 'predictions.html');
  });
  for (const filename of ['index.html', 'styles.css', 'login.js', 'app.js']) {
    app.get(`/api/${filename}`, (req, res) => sendPage(res, filename));
  }
 app.get('/api/assets/charts/:filename', (req, res) => {

    if (!/^shap_[0-9]+\.png$/.test(req.params.filename)) return res.sendStatus(404);
    return res.sendFile(path.join(apiDir, 'assets', 'charts', req.params.filename));
  });
  app.get(
  '/api/assets/charts/:filename',
  canViewShap,
  (req, res) => {
    if (!/^shap_[0-9]+\.png$/.test(req.params.filename)) {
      return res.sendStatus(404);
    }

    return res.sendFile(
      path.join(apiDir, 'assets', 'charts', req.params.filename)
    );
  }
);
  app.get('/app.js', (req, res) => res.sendFile(path.join(apiDir, 'app.js')));

  app.get('/api/predictions', authenticated, asyncRoute(async (req, res) => {
    const predictions = await withConnection(async connection => {
      const [participants] = await connection.execute(queries.participant_permissions, [req.session.participant_id]);
      const canViewShap = Boolean(participants[0]?.can_view_shap_explanations);
      const [rows] = await connection.execute(queries.predictions);
      return rows.map(row => {
        const result = {
          row_index: row.row_index,
          prediction: row.predicted_class,
          actual_class: row.actual_class,
          prediction_probabilities: decodeJson(row.prediction_probabilities, []),
          model_global_feature_importance_top_10: decodeJson(row.global_feature_importance, [])
        };
        if (canViewShap) result.shap_explanation = decodeJson(row.shap_explanation, {});
        return result;
      });
    });
    res.json(predictions);
  }));

  app.post('/api/login', asyncRoute(async (req, res) => {
    const id = integer(req.body?.participant_id);
    if (id === null) return res.status(400).json({ error: 'Participant ID is required' });
    const password = String(req.body?.password ?? '').trim();
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (id <= 0) return res.status(401).json({ error: 'Wrong password, try again' });
    const hash = crypto.createHash('sha256').update(password).digest('hex');
    const participant = await withConnection(async connection => {
      const [rows] = await connection.execute(queries.participant_login, [id]);
      if (!rows[0] || rows[0].password !== hash) return null;
      await connection.execute(queries.update_last_accessed, [id]);
      return rows[0];
    });
    if (!participant) return res.status(401).json({ error: 'Wrong password, try again' });
    req.session.participant_id = id;
    req.session.can_view_shap_explanations = participant.can_view_shap_explanations;
    return res.json({ participant_id: id });
  }));

  app.post('/api/logout', (req, res) => {
    req.session = null;
    res.json({ message: 'Logged out' });
  });
  app.get('/api/session', asyncRoute(async (req, res) => {
    const id = req.session.participant_id;
    if (id == null) return res.json({ participant_id: null, can_view_shap_explanations: false });
    const canViewShap = await withConnection(async connection => {
      const [rows] = await connection.execute(queries.participant_permissions, [id]);
      return Boolean(rows[0]?.can_view_shap_explanations);
    });
    return res.json({ participant_id: id, can_view_shap_explanations: canViewShap });
  }));
  app.post('/api/trust-levels', authenticated, asyncRoute(async (req, res) => {
    const prediction = integer(req.body?.prediction_number);
    const rating = integer(req.body?.rating);
    if (prediction === null || rating === null) {
      return res.status(400).json({ error: 'prediction_number and rating are required' });
    }
    if (prediction < 0) return res.status(400).json({ error: 'prediction_number must be a positive integer' });
    if (rating < 1 || rating > 5) return res.status(400).json({ error: 'rating must be between 1 and 5' });
    const id = req.session.participant_id;
    await withConnection(connection => connection.execute(queries.save_trust_level, [id, prediction, rating]));
    return res.json({ userid: id, prediction_number: prediction, rating });
  }));
  app.get('/api/trust-levels/:userid(\\d+)', authenticated, asyncRoute(async (req, res) => {
    const id = Number(req.params.userid);
    if (id !== req.session.participant_id) return res.status(403).json({ error: "Cannot load another participant's ratings" });
    const rows = await withConnection(async connection => {
      const [result] = await connection.execute(queries.get_trust_levels, [id]);
      return result;
    });
    for (const row of rows) {
      if (row.timestamp != null) row.timestamp = row.timestamp.replace(' ', 'T');
    }
    return res.json(rows);
  }));

  app.use((error, req, res, next) => {
    if (error.status === 400 && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    console.error('API request failed', error);
    if (res.headersSent) return next(error);
    return res.status(error.status || 500).json({ error: error.status === 404 ? 'Not found' : 'Database error' });
  });
  return app;
}

const app = createApp();
app.listen(Number(process.env.API_PORT ?? '8081'), '0.0.0.0', () => {
    console.log(`API listening on port ${process.env.API_PORT ?? '8081'}`);
});

module.exports = { createApp, loadQueries };
