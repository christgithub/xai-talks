const resultsContainer = document.getElementById('results');
const statusElement = document.getElementById('status');
const summaryElement = document.getElementById('summary');
const TRUST_RATINGS_KEY = 'prediction-trust-ratings';
let participantId = null;
let canViewShapExplanations = false;

const FLOW_FEATURES = [
    {name: 'Fwd IAT Mean', label: 'Fwd IAT Mean (µs)'},
    {name: 'Flow IAT Mean', label: 'Flow IAT Mean (µs)'},
    {name: 'Fwd IAT Max', label: 'Fwd IAT Max (µs)'},
    {name: 'Flow Packets/s', label: 'Flow Packets/s (packets/s)'},
    {name: 'Bwd Packets/s', label: 'Bwd Packets/s (packets/s)'},
    {name: 'Flow IAT Max', label: 'Flow IAT Max (µs)'},
    {name: 'Flow Bytes/s', label: 'Flow Bytes/s (bytes/s)'},
    {name: 'Init_Win_bytes_backward', label: 'Init_Win_bytes_backward (bytes)'},
    {name: 'Flow Duration', label: 'Flow Duration (µs)'},
    {name: 'Fwd Packets/s', label: 'Fwd Packets/s (packets/s)'}
];

function getUserId() {
    return participantId;
}

function getTrustRatings() {
    const key = participantId ? `${TRUST_RATINGS_KEY}-${participantId}` : TRUST_RATINGS_KEY;
    try {
        return JSON.parse(localStorage.getItem(key)) || {};
    } catch (error) {
        return {};
    }
}

function saveTrustRatings(ratings) {
    const key = participantId ? `${TRUST_RATINGS_KEY}-${participantId}` : TRUST_RATINGS_KEY;
    localStorage.setItem(key, JSON.stringify(ratings));
}

async function saveTrustRating(rowIndex, rating) {
    const ratings = getTrustRatings();
    ratings[String(rowIndex)] = rating;
    saveTrustRatings(ratings);

    try {
        const response = await fetch('/api/trust-levels', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
                prediction_number: Number(rowIndex),
                rating: rating
            })
        });

        if (!response.ok) {
            const errorBody = await response.json().catch(() => ({}));
            throw new Error(errorBody.error || `HTTP ${response.status}`);
        }
    } catch (error) {
        console.error('Could not save trust level:', error);
    }
}

async function loadSavedTrustLevels() {
    try {
        const response = await fetch(`/api/trust-levels/${getUserId()}`);
        if (!response.ok) return;

        const savedRatings = await response.json();
        const ratings = getTrustRatings();
        savedRatings.forEach(item => {
            ratings[String(item.prediction_number)] = Number(item.rating);
        });
        saveTrustRatings(ratings);
    } catch (error) {
        console.error('Could not load saved trust levels:', error);
    }
}

function escapeHtml(value) {
    const element = document.createElement('span');
    element.textContent = String(value);
    return element.innerHTML;
}

function formatNumber(value) {
    if (value === null || value === undefined || (typeof value !== 'number' && typeof value !== 'string')
        || (typeof value === 'string' && !value.trim())) return '—';
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(2) : '—';
}

function formatFeatureValue(value) {
    const formatted = formatNumber(value);
    return formatted !== '—' && Number(value) < 0 ? 'Unavailable' : formatted;
}

function renderFeatureList(features, positive) {
    if (!features?.length) {
        return '<p class="empty">No contributing features</p>';
    }

    return features.map(feature => `
        <div class="feature-item" title="Feature value: ${formatFeatureValue(feature.feature_value)}">
            <span class="feature-name">${escapeHtml(feature.feature)}</span>
            <span class="feature-value ${positive ? 'positive' : 'negative'}">
                ${positive ? '+' : ''}${formatNumber(feature.shap_value)}
            </span>
        </div>
    `).join('');
}

function renderTrustRating(result) {
    const ratings = getTrustRatings();
    const selectedRating = Number(ratings[String(result.row_index)]) || 0;
    const stars = [1, 2, 3, 4, 5].map(rating => `
        <button
            type="button"
            class="trust-star ${rating <= selectedRating ? 'selected' : ''}"
            data-rating="${rating}"
            data-row-index="${escapeHtml(result.row_index)}"
            aria-label="Rate ${rating} out of 5"
            aria-pressed="${rating === selectedRating}">
            ★
        </button>
    `).join('');

    return `
        <section class="trust-section">
            <h3>Prediction Trust Level</h3>
            <div class="trust-rating" aria-label="Trust rating for row ${escapeHtml(result.row_index)}">
                <span class="trust-label">Your rating</span>
                <div class="star-buttons">${stars}</div>
                <span class="trust-value">${selectedRating ? `${selectedRating}/5` : 'Not rated'}</span>
            </div>
        </section>
    `;

}

function renderGlobalImportance(features) {
    if (!Array.isArray(features) || features.length === 0) {
        return '<p class="empty">No flow feature data</p>';
    }

    const featureValuesByName = new Map(
        features.map(feature => [String(feature.feature), feature.feature_value])
    );

    const flowFeatures = FLOW_FEATURES.map(({name, label}, index) => ({
        rank: index + 1,
        feature: label,
        featureValue: featureValuesByName.has(name)
            ? featureValuesByName.get(name)
            : null
    }));

    const splitIndex = Math.ceil(flowFeatures.length / 2);
    const leftFeatures = flowFeatures.slice(0, splitIndex);
    const rightFeatures = flowFeatures.slice(splitIndex);

    const renderColumn = (columnFeatures) => `
        <div class="feature-list">
            ${columnFeatures.map(feature => `
                <div class="feature-item" title="Row feature value: ${formatFeatureValue(feature.featureValue)}">
                    <span class="global-rank">${feature.rank}</span>
                    <span class="feature-name">${escapeHtml(feature.feature)}</span>
                    <span class="importance-value">${formatFeatureValue(feature.featureValue)}</span>
                </div>
            `).join('')}
        </div>
    `;

    return `
        <section class="global-importance">
            <h3>Flow features value</h3>
            <div class="feature-columns global-importance-columns">
                <div class="feature-column">
                    <h4>Features 1–${splitIndex}</h4>
                    ${renderColumn(leftFeatures)}
                </div>
                <div class="feature-column">
                    <h4>Features ${splitIndex + 1}–${flowFeatures.length}</h4>
                    ${renderColumn(rightFeatures)}
                </div>
            </div>
        </section>
    `;
}

function renderResult(result, position) {
    const explanation = result.shap_explanation || {};

    const globalImportanceHtml = renderGlobalImportance(
        result.model_global_feature_importance_top_10
    );

    const shapHtml = canViewShapExplanations ? `
                    <section class="shap-view-section">
                        <div class="shap-view-heading">
                            <h3>SHAP Explanation</h3>
                            <div class="shap-view-toggle" role="group" aria-label="SHAP display mode">
                                <button type="button" class="shap-view-button active" data-shap-view="details" data-row-index="${escapeHtml(result.row_index)}" aria-pressed="true">Details</button>
                                <button type="button" class="shap-view-button" data-shap-view="chart" data-row-index="${escapeHtml(result.row_index)}" aria-pressed="false">Chart</button>
                            </div>
                        </div>
                        <div class="shap-details-view" data-shap-view-panel="details" data-row-index="${escapeHtml(result.row_index)}">
                            <span class="base-value">Base value: ${formatNumber(explanation.base_value)}</span>
                            <div class="feature-columns">
                                <section class="feature-column">
                                    <h4 class="positive">Top positive</h4>
                                    <div class="feature-list">
                                        ${renderFeatureList(explanation.top_positive_contributors, true)}
                                    </div>
                                </section>
                                <section class="feature-column">
                                    <h4 class="negative">Top negative</h4>
                                    <div class="feature-list">
                                        ${renderFeatureList(explanation.top_negative_contributors, false)}
                                    </div>
                                </section>
                            </div>
                        </div>
                        <div class="shap-chart-view" data-shap-view-panel="chart" data-row-index="${escapeHtml(result.row_index)}" hidden>
                            <img
                                src="/api/assets/charts/shap_${encodeURIComponent(result.row_index)}.png"
                                alt="SHAP explanation chart for result ${escapeHtml(result.row_index)}"
                                loading="lazy"
                            >
                        </div>
                    </section>` : '';

    return `
        <article class="result-card">
            <header class="card-header">
                <div>
                    <p class="row-index">Result ${position + 1}</p>
                    <h2>${escapeHtml(result.prediction)}</h2>
                </div>
                <div class="header-actions">
                    <span class="prediction-pill">Predicted</span>
                </div>
            </header>

            <div class="card-body">
                <div class="explanation-panel">
                    ${globalImportanceHtml}
                    ${shapHtml}
                    ${renderTrustRating(result)}
                </div>
            </div>
        </article>
    `;
}

function renderResults(results) {
    if (!Array.isArray(results) || results.length === 0) {
        statusElement.hidden = false;
        statusElement.textContent = 'No prediction results found.';
        statusElement.className = 'status';
        summaryElement.hidden = true;
        return;
    }

    statusElement.hidden = true;
    summaryElement.hidden = false;

    document.getElementById('total-count').textContent = results.length;
    document.getElementById('class-count').textContent =
        new Set(results.map(result => result.prediction)).size;
    document.getElementById('base-count').textContent = canViewShapExplanations
        ? results.filter(result => result.shap_explanation).length
        : 0;
    const shapSummaryCard = document.getElementById('base-count')?.closest('article');
    if (shapSummaryCard) {
        shapSummaryCard.hidden = !canViewShapExplanations;
    }

    resultsContainer.innerHTML = results.map(renderResult).join('');

    updateRatingProgress(results.length);
}

function updateRatingProgress(totalPredictions) {
    const ratedCount = Object.keys(getTrustRatings()).length;
    const total = Number(totalPredictions) || 0;
    const cappedRatedCount = Math.min(ratedCount, total);
    const percentage = total > 0 ? (cappedRatedCount / total) * 100 : 0;

    const ratedCountElement = document.getElementById('rated-count');
    const ratingTotalElement = document.getElementById('rating-total');
    const progressTrack = document.querySelector('.rating-progress-track');
    const progressFill = document.getElementById('rating-progress-fill');

    if (ratedCountElement) ratedCountElement.textContent = String(cappedRatedCount);
    if (ratingTotalElement) ratingTotalElement.textContent = `of ${total}`;
    if (progressTrack) {
        progressTrack.setAttribute('aria-valuemax', String(total));
        progressTrack.setAttribute('aria-valuenow', String(cappedRatedCount));
    }
    if (progressFill) progressFill.style.width = `${percentage}%`;
}

resultsContainer.addEventListener('click', event => {
    const star = event.target.closest('.trust-star');
    if (!star) return;

    const rowIndex = star.dataset.rowIndex;
    const rating = Number(star.dataset.rating);
    saveTrustRating(rowIndex, rating);

    const ratingControl = star.closest('.trust-rating');
    ratingControl.querySelectorAll('.trust-star').forEach(button => {
        const buttonRating = Number(button.dataset.rating);
        button.classList.toggle('selected', buttonRating <= rating);
        button.setAttribute('aria-pressed', String(buttonRating === rating));
    });
    ratingControl.querySelector('.trust-value').textContent = `${rating}/5`;

    // Update the banner rated count and progress bar after rating change
    const totalPredictions = document.getElementById('total-count')?.textContent || 0;
    updateRatingProgress(totalPredictions);
});

// SHAP view toggle logic
resultsContainer.addEventListener('click', event => {
    const shapButton = event.target.closest('.shap-view-button');
    if (!shapButton) return;

    const rowIndex = shapButton.dataset.rowIndex;
    const selectedView = shapButton.dataset.shapView;

    // Find all toggle buttons for this result
    const allButtons = resultsContainer.querySelectorAll(`.shap-view-button[data-row-index="${rowIndex}"]`);
    allButtons.forEach(btn => {
        const isActive = btn.dataset.shapView === selectedView;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });

    // Show/hide the correct panels
    const allPanels = resultsContainer.querySelectorAll(`[data-shap-view-panel][data-row-index="${rowIndex}"]`);
    allPanels.forEach(panel => {
        panel.hidden = panel.dataset.shapViewPanel !== selectedView;
    });
});

async function loadPredictionsOutput() {
    try {
        const response = await fetch('/api/predictions');
        if (!response.ok) {
            const errorBody = await response.json().catch(() => ({}));
            throw new Error(errorBody.error || `Could not load predictions (HTTP ${response.status})`);
        }

        await loadSavedTrustLevels();
        const predictions = await response.json();
        renderResults(predictions);

        // Update the banner rated count and progress bar after ratings are loaded
        updateRatingProgress(predictions.length);
    } catch (error) {
        statusElement.hidden = false;
        statusElement.className = 'status error';
        statusElement.textContent = `${error.message}. Run main.py first to populate prediction_results.`;
    }
}

// --- Session initialization for the prediction results page ---

async function initializePredictionPage() {
    try {
        const response = await fetch('/api/session');
        if (!response.ok) {
            window.location.href = '/api/';
            return;
        }

        const sessionData = await response.json();
        if (!sessionData.participant_id) {
            window.location.href = '/api/';
            return;
        }

        participantId = sessionData.participant_id;
        const participantIdElement = document.getElementById('participant-id');
        if (participantIdElement) {
            participantIdElement.textContent = `Logged in as: ID ${participantId}`;
        }
        canViewShapExplanations = Boolean(sessionData.can_view_shap_explanations);
        await loadPredictionsOutput();

    } catch (error) {
        window.location.href = '/api/';
    }
}

initializePredictionPage();

// --- Logout handling ---
async function logoutParticipant() {
    try {
        await fetch('/api/logout', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'}
        });
    } catch (error) {
        console.error('Could not invalidate the session:', error);
    } finally {
        window.location.replace('/api/');
    }
}

const logoutButton = document.getElementById('logout-button');
if (logoutButton) {
    logoutButton.addEventListener('click', logoutParticipant);
}

// Invalidate browser-session authentication when the predictions page is left or closed.
function invalidateSessionOnExit() {
    if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/logout');
    } else {
        fetch('/api/logout', {
            method: 'POST',
            keepalive: true,
            headers: {'Content-Type': 'application/json'}
        }).catch(() => {});
    }
}

window.addEventListener('pagehide', invalidateSessionOnExit);
window.addEventListener('beforeunload', invalidateSessionOnExit);
