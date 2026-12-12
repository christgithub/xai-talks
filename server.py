import logging
import os
import json
import hashlib
import re

import mysql.connector
from flask import Flask, abort, jsonify, request, send_from_directory, session

API_DIR = os.path.dirname(os.path.abspath(__file__))

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)
app = Flask(__name__, static_folder=None)
app.secret_key = os.getenv('API_SESSION_SECRET', 'research-project-session-secret')
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
app.config['SESSION_COOKIE_SECURE'] = False
app.config['SESSION_PERMANENT'] = False
app.config['SESSION_REFRESH_EACH_REQUEST'] = False


def get_connection():
    return mysql.connector.connect(
        host=os.getenv('MYSQL_HOST', 'mysql'),
        port=int(os.getenv('MYSQL_PORT', '3306')),
        database=os.getenv('MYSQL_DATABASE', 'research_project'),
        user=os.getenv('MYSQL_USER', 'research_user'),
        password=os.getenv('MYSQL_PASSWORD', 'research_password'),
        charset='utf8mb4'
    )


@app.route('/api/')
def api_index():
    if session.get('participant_id') is not None:
        return send_from_directory(API_DIR, 'predictions.html')
    return send_from_directory(API_DIR, 'index.html')


@app.route('/api/predictions.html')
def prediction_page():
    if session.get('participant_id') is None:
        return '', 302, {'Location': '/api/'}
    return send_from_directory(API_DIR, 'predictions.html')


@app.route('/api/<path:filename>')
def api_assets(filename):
    if filename not in {'index.html', 'styles.css', 'login.js', 'app.js'}:
        abort(404)
    return send_from_directory(API_DIR, filename)


@app.route('/api/assets/charts/<filename>')
def chart_asset(filename):
    if not re.fullmatch(r'shap_[0-9]+\.png', filename):
        abort(404)
    return send_from_directory(os.path.join(API_DIR, 'assets', 'charts'), filename)


@app.route('/api/predictions', methods=['GET'])
def get_predictions():
    if session.get('participant_id') is None:
        return jsonify({'error': 'Not authenticated'}), 401

    participant_id = session['participant_id']
    connection = None
    try:
        connection = get_connection()
        cursor = connection.cursor(dictionary=True)

        cursor.execute(
            "SELECT can_view_shap_explanations FROM participants WHERE id = %s",
            (participant_id,)
        )
        participant = cursor.fetchone()
        can_view_shap = bool(participant and participant['can_view_shap_explanations'])

        cursor.execute(
            """
            SELECT row_index, predicted_class, actual_class, base_value,
                   shap_explanation, global_feature_importance,
                   prediction_probabilities, trust_rating
            FROM prediction_results
            ORDER BY row_index, id
            """
        )

        predictions = []
        for row in cursor.fetchall():
            def decode_json_field(field, default):
                value = row.get(field)
                if value is None:
                    return default
                if isinstance(value, (dict, list)):
                    return value
                try:
                    return json.loads(value)
                except (TypeError, json.JSONDecodeError):
                    return default

            prediction = {
                'row_index': row['row_index'],
                'prediction': row['predicted_class'],
                'actual_class': row['actual_class'],
                'prediction_probabilities': decode_json_field('prediction_probabilities', []),
                'model_global_feature_importance_top_10': decode_json_field('global_feature_importance', [])
            }

            if can_view_shap:
                prediction['shap_explanation'] = decode_json_field('shap_explanation', {})

            predictions.append(prediction)

        return jsonify(predictions)
    except mysql.connector.Error as error:
        logger.exception("Could not load prediction results")
        return jsonify({'error': 'Database error', 'details': str(error)}), 500
    finally:
        if connection:
            connection.close()


@app.route('/api/login', methods=['POST'])
def login():
    data = request.get_json(silent=True) or {}
    try:
        participant_id = int(data['participant_id'])
    except (KeyError, TypeError, ValueError):
        return jsonify({'error': 'Participant ID is required'}), 400

    password = str(data.get('password', '')).strip()
    if not password:
        return jsonify({'error': 'Password is required'}), 400

    if participant_id <= 0:
        return jsonify({'error': 'Wrong password, try again'}), 401

    # Hash the submitted password with SHA-256
    password_hash = hashlib.sha256(password.encode('utf-8')).hexdigest()

    connection = None
    try:
        connection = get_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, password, can_view_shap_explanations FROM participants WHERE id = %s",
            (participant_id,)
        )
        participant = cursor.fetchone()

        if participant is None:
            return jsonify({'error': 'Wrong password, try again'}), 401

        if not isinstance(participant['password'], str) or participant['password'] != password_hash:
            return jsonify({'error': 'Wrong password, try again'}), 401

        cursor.execute(
            "UPDATE participants SET last_accessed = CURRENT_TIMESTAMP WHERE id = %s",
            (participant_id,)
        )
        connection.commit()

        session['participant_id'] = participant_id
        session['can_view_shap_explanations'] = participant['can_view_shap_explanations']
        logger.info("Participant %d logged in", participant_id)
        return jsonify({'participant_id': participant_id}), 200
    except mysql.connector.Error as error:
        if connection:
            connection.rollback()
        logger.exception("Could not authenticate participant")
        return jsonify({'error': 'Database error', 'details': str(error)}), 500
    finally:
        if connection:
            connection.close()


@app.route('/api/logout', methods=['POST'])
def logout():
    session.pop('participant_id', None)
    session.pop('can_view_shap_explanations', None)
    return jsonify({'message': 'Logged out'}), 200


@app.route('/api/session', methods=['GET'])
def get_session():
    participant_id = session.get('participant_id')
    if participant_id is None:
        return jsonify({'participant_id': None, 'can_view_shap_explanations': False}), 200

    connection = None
    try:
        connection = get_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT can_view_shap_explanations FROM participants WHERE id = %s",
            (participant_id,)
        )
        participant = cursor.fetchone()
        can_view_shap = bool(participant and participant['can_view_shap_explanations'])
        return jsonify({
            'participant_id': participant_id,
            'can_view_shap_explanations': can_view_shap
        }), 200
    except mysql.connector.Error:
        logger.exception("Could not load participant session permissions")
        return jsonify({'error': 'Database error'}), 500
    finally:
        if connection:
            connection.close()


@app.route('/api/trust-levels', methods=['POST'])
def save_trust_level():
    if 'participant_id' not in session:
        return jsonify({'error': 'Not authenticated'}), 401

    data = request.get_json(silent=True) or {}

    try:
        prediction_number = int(data['prediction_number'])
        rating = int(data['rating'])
    except (KeyError, TypeError, ValueError):
        return jsonify({'error': 'prediction_number and rating are required'}), 400

    participant_id = session['participant_id']

    if prediction_number < 0:
        return jsonify({'error': 'prediction_number must be a positive integer'}), 400
    if rating < 1 or rating > 5:
        return jsonify({'error': 'rating must be between 1 and 5'}), 400

    connection = None
    try:
        connection = get_connection()
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO user_trust_levels (userid, prediction_number, rating)
            VALUES (%s, %s, %s)
            ON DUPLICATE KEY UPDATE
                rating = VALUES(rating),
                timestamp = CURRENT_TIMESTAMP
            """,
            (participant_id, prediction_number, rating)
        )
        connection.commit()
        logger.info("Saved trust level: user=%d prediction=%d rating=%d",
                    participant_id, prediction_number, rating)
        return jsonify({
            'userid': participant_id,
            'prediction_number': prediction_number,
            'rating': rating
        }), 200
    except mysql.connector.Error as error:
        if connection:
            connection.rollback()
        logger.exception("Could not save trust level")
        return jsonify({'error': 'Database error', 'details': str(error)}), 500
    finally:
        if connection:
            connection.close()


@app.route('/api/trust-levels/<int:userid>', methods=['GET'])
def get_trust_levels(userid):
    if 'participant_id' not in session:
        return jsonify({'error': 'Not authenticated'}), 401
    if session['participant_id'] != userid:
        return jsonify({'error': 'Cannot load another participant\'s ratings'}), 403

    connection = None
    try:
        connection = get_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT userid, prediction_number, rating, timestamp
            FROM user_trust_levels
            WHERE userid = %s
            ORDER BY prediction_number
            """,
            (userid,)
        )
        rows = cursor.fetchall()
        # Make timestamps JSON-safe (convert to string)
        for row in rows:
            if 'timestamp' in row and row['timestamp'] is not None:
                row['timestamp'] = row['timestamp'].isoformat()
        return jsonify(rows)
    except mysql.connector.Error as error:
        logger.exception("Could not load trust levels")
        return jsonify({'error': 'Database error', 'details': str(error)}), 500
    finally:
        if connection:
            connection.close()


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=int(os.getenv('API_PORT', '8081')))
