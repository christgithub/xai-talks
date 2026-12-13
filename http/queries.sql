-- name: participant_permissions
SELECT can_view_shap_explanations FROM participants WHERE id = %s

-- name: predictions
SELECT row_index, predicted_class, actual_class, base_value,
       shap_explanation, global_feature_importance,
       prediction_probabilities, trust_rating
FROM prediction_results
ORDER BY row_index, id

-- name: participant_login
SELECT id, password, can_view_shap_explanations FROM participants WHERE id = %s

-- name: update_last_accessed
UPDATE participants SET last_accessed = CURRENT_TIMESTAMP WHERE id = %s

-- name: save_trust_level
INSERT INTO user_trust_levels (userid, prediction_number, rating)
VALUES (%s, %s, %s)
ON DUPLICATE KEY UPDATE
    rating = VALUES(rating),
    timestamp = CURRENT_TIMESTAMP

-- name: get_trust_levels
SELECT userid, prediction_number, rating, timestamp
FROM user_trust_levels
WHERE userid = %s
ORDER BY prediction_number
