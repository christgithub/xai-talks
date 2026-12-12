const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');

if (loginForm) {
    loginForm.addEventListener('submit', async event => {
        event.preventDefault();

        const participantId = document.getElementById('participant-id').value.trim();
        const password = document.getElementById('password').value;

        if (!participantId || !password) {
            loginError.hidden = false;
            loginError.textContent = 'Please enter your Participant ID and Password.';
            return;
        }

        try {
            const response = await fetch('/api/login', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    participant_id: participantId,
                    password: password
                })
            });

            const data = await response.json().catch(() => ({}));
            if (response.ok) {
                window.location.href = '/api/predictions.html';
            } else {
                loginError.hidden = false;
                loginError.textContent = data.error || 'Wrong password, try again';
            }
        } catch (error) {
            loginError.hidden = false;
            loginError.textContent = 'Login error. Please try again.';
        }
    });
}

async function checkExistingSession() {
    try {
        const response = await fetch('/api/session');
        if (!response.ok) return;
        const data = await response.json();
        if (data.participant_id) {
            window.location.href = '/api/predictions.html';
        }
    } catch (error) {
        // Stay on the login page if session verification is unavailable.
    }
}

checkExistingSession();

