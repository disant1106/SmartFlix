// ============================================
// API Helper
// ============================================
const API_BASE = window.location.origin + '/api';
const POSTER_FALLBACK_URL = '/assets/poster-fallback.svg';
let activeRequests = 0;
let progressHideTimer;

function updateRequestProgress(delta) {
    activeRequests = Math.max(0, activeRequests + delta);
    let progress = document.getElementById('app-progress');
    if (!progress && document.body) {
        progress = document.createElement('div');
        progress.id = 'app-progress';
        progress.setAttribute('role', 'progressbar');
        progress.setAttribute('aria-label', 'Loading page data');
        document.body.appendChild(progress);
    }
    if (!progress) return;
    clearTimeout(progressHideTimer);
    progress.classList.toggle('active', activeRequests > 0);
    progress.setAttribute('aria-hidden', String(activeRequests === 0));
    if (activeRequests === 0) progressHideTimer = setTimeout(() => progress.classList.remove('finishing'), 300);
    else progress.classList.add('finishing');
}

async function apiRequest(endpoint, options = {}) {
    updateRequestProgress(1);
    try {
        const response = await fetch(API_BASE + endpoint, {
            credentials: 'same-origin',
            ...options
        });
        const contentType = response.headers.get('content-type') || '';
        const payload = contentType.includes('application/json') ? await response.json() : {};
        if (!response.ok) {
            return { error: payload.error || `Request failed (${response.status})`, status: response.status };
        }
        return payload;
    } catch (error) {
        console.error('Network request failed', error);
        return { error: 'Unable to reach SmartFlix. Check your connection and try again.', networkError: true };
    } finally {
        updateRequestProgress(-1);
    }
}

const api = {
    async get(endpoint) {
        return apiRequest(endpoint);
    },
    async getShows(movieId = null, city = null) {
        let url = `${API_BASE}/shows`;
        const params = [];
        if (movieId) params.push(`movie_id=${movieId}`);
        if (city) params.push(`city=${encodeURIComponent(city)}`);
        
        if (params.length > 0) {
            url += '?' + params.join('&');
        }
        return apiRequest(url.slice(API_BASE.length));
    },
    async getCities() {
        return this.get('/cities');
    },
    async getFood() {
        return this.get('/food');
    },
    async post(endpoint, data) {
        return apiRequest(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
    },
    async delete(endpoint) {
        return apiRequest(endpoint, { method: 'DELETE' });
    },
    async patch(endpoint, data) {
        return apiRequest(endpoint, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
    },
    async put(endpoint, data) {
        return apiRequest(endpoint, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
    }
};

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    })[character]);
}

function safeImageUrl(value) {
    try {
        const url = new URL(String(value || ''), window.location.origin);
        return ['http:', 'https:'].includes(url.protocol) ? escapeHtml(url.href) : '';
    } catch {
        return '';
    }
}

function posterImageUrl(value) {
    return safeImageUrl(value) || POSTER_FALLBACK_URL;
}

function usePosterFallback(image) {
    if (!image || image.dataset.fallbackApplied === 'true') return;
    image.dataset.fallbackApplied = 'true';
    image.src = POSTER_FALLBACK_URL;
}

document.addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement && event.target.matches('.movie-poster, .movie-thumb')) {
        usePosterFallback(event.target);
    }
}, true);

// Authentication is held in an HttpOnly cookie. Only the display profile is
// cached here after the server validates the current session.
const session = {
    _user: null,
    get user() { return this._user; },
    set user(user) { this._user = user; },
    async refresh() {
        const result = await api.get('/me');
        this._user = result.error ? null : result.user;
        return this._user;
    },
    async logout() {
        await api.post('/logout', {});
        this._user = null;
        location.href = '/';
    }
};
session.ready = session.refresh();

// Toast notification
function showToast(msg, type = 'success') {
    let region = document.getElementById('toast-region');
    if (!region) {
        region = document.createElement('div');
        region.id = 'toast-region';
        region.className = 'toast-region';
        region.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
        document.body.appendChild(region);
    }
    const toast = document.createElement('div');
    const icon = document.createElement('span');
    const copy = document.createElement('span');
    toast.className = `toast ${type}`;
    icon.className = 'toast-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = type === 'error' ? '!' : '✓';
    copy.textContent = msg;
    toast.append(icon, copy);
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    region.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
        toast.classList.remove('show');
        toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    }, 3200);
}

function renderCardSkeletons(container, count = 5) {
    if (!container) return;
    container.innerHTML = `<div class="skeleton-row" aria-label="Loading movies">${Array.from({ length: count }, () => `
        <div class="skeleton-card" aria-hidden="true">
            <span class="skeleton skeleton-poster"></span>
            <span class="skeleton skeleton-title"></span>
            <span class="skeleton skeleton-meta"></span>
        </div>`).join('')}</div>`;
}

function setButtonLoading(button, loading, label = 'Working…') {
    if (!button) return;
    if (loading) {
        button.dataset.originalLabel = button.textContent;
        button.textContent = label;
        button.disabled = true;
        button.classList.add('is-loading');
        button.setAttribute('aria-busy', 'true');
    } else {
        button.textContent = button.dataset.originalLabel || button.textContent;
        button.disabled = false;
        button.classList.remove('is-loading');
        button.removeAttribute('aria-busy');
    }
}

function renderError(container, message, retry) {
    if (!container) return;
    container.replaceChildren();
    const panel = document.createElement('div');
    panel.className = 'error-panel';
    panel.setAttribute('role', 'alert');
    const title = document.createElement('h3');
    title.textContent = 'Something went wrong';
    const detail = document.createElement('p');
    detail.textContent = message || 'Please try again.';
    panel.append(title, detail);
    if (typeof retry === 'function') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-primary btn-sm';
        button.textContent = 'Try again';
        button.addEventListener('click', retry);
        panel.appendChild(button);
    }
    container.appendChild(panel);
}

function confirmAction({ title = 'Please confirm', message, confirmLabel = 'Confirm', danger = false }) {
    return new Promise(resolve => {
        const previousFocus = document.activeElement;
        const backdrop = document.createElement('div');
        backdrop.className = 'dialog-backdrop';
        backdrop.innerHTML = `
            <section class="app-dialog" role="dialog" aria-modal="true" aria-labelledby="app-dialog-title" aria-describedby="app-dialog-message">
                <h2 id="app-dialog-title"></h2>
                <p id="app-dialog-message"></p>
                <div class="dialog-actions">
                    <button type="button" class="btn btn-secondary" data-dialog-cancel>Keep booking</button>
                    <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog-confirm></button>
                </div>
            </section>`;
        backdrop.querySelector('#app-dialog-title').textContent = title;
        backdrop.querySelector('#app-dialog-message').textContent = message;
        backdrop.querySelector('[data-dialog-confirm]').textContent = confirmLabel;
        const cancel = backdrop.querySelector('[data-dialog-cancel]');
        const confirm = backdrop.querySelector('[data-dialog-confirm]');
        const close = value => {
            document.removeEventListener('keydown', onKeydown);
            backdrop.remove();
            if (previousFocus && previousFocus.focus) previousFocus.focus();
            resolve(value);
        };
        const onKeydown = event => {
            if (event.key === 'Escape') close(false);
            if (event.key === 'Tab') {
                const target = document.activeElement === confirm && !event.shiftKey ? cancel :
                    document.activeElement === cancel && event.shiftKey ? confirm : null;
                if (target) { event.preventDefault(); target.focus(); }
            }
        };
        cancel.addEventListener('click', () => close(false));
        confirm.addEventListener('click', () => close(true));
        backdrop.addEventListener('click', event => { if (event.target === backdrop) close(false); });
        document.addEventListener('keydown', onKeydown);
        document.body.appendChild(backdrop);
        cancel.focus();
    });
}

function inputAction({ title, label, type = 'text', autocomplete = 'off', minLength = 0 }) {
    return new Promise(resolve => {
        const previousFocus = document.activeElement;
        const backdrop = document.createElement('div');
        const titleId = `input-dialog-${Date.now()}`;
        backdrop.className = 'dialog-backdrop';
        backdrop.innerHTML = `
            <form class="app-dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
                <h2 id="${titleId}"></h2>
                <label class="dialog-label" for="dialog-input"></label>
                <input class="form-control" id="dialog-input" required>
                <div class="dialog-actions">
                    <button type="button" class="btn btn-secondary" data-dialog-cancel>Cancel</button>
                    <button type="submit" class="btn btn-primary">Continue</button>
                </div>
            </form>`;
        backdrop.querySelector('h2').textContent = title;
        backdrop.querySelector('label').textContent = label;
        const input = backdrop.querySelector('input');
        input.type = type;
        input.autocomplete = autocomplete;
        input.minLength = minLength;
        const close = value => {
            document.removeEventListener('keydown', onKeydown);
            backdrop.remove();
            if (previousFocus && previousFocus.focus) previousFocus.focus();
            resolve(value);
        };
        const onKeydown = event => { if (event.key === 'Escape') close(null); };
        backdrop.querySelector('form').addEventListener('submit', event => {
            event.preventDefault();
            if (event.currentTarget.reportValidity()) close(input.value);
        });
        backdrop.querySelector('[data-dialog-cancel]').addEventListener('click', () => close(null));
        document.addEventListener('keydown', onKeydown);
        document.body.appendChild(backdrop);
        input.focus();
    });
}

// Update navbar auth state
async function updateNav() {
    await session.ready;
    const authArea = document.getElementById('auth-area');
    if (!authArea) return;
    const u = session.user;
    if (u) {
        authArea.innerHTML = `
            <span class="nav-greeting">Hi, ${escapeHtml(u.name || '')}</span>
            <a href="/profile.html" class="nav-link">Profile</a>
            <a href="/bookings.html" class="nav-link">My Bookings</a>
            ${u.role === 'admin' ? '<a href="/admin.html" class="nav-link">Admin</a>' : ''}
            <button type="button" class="nav-link nav-logout" data-logout>Logout</button>
        `;
        authArea.querySelector('[data-logout]').addEventListener('click', () => session.logout());
    } else {
        authArea.innerHTML = `<a href="/auth.html" class="btn btn-primary btn-sm">Login</a>`;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const main = document.querySelector('main, .container, .container-inner, #movies-container');
    if (main && !main.id) main.id = 'main-content';
    if (main && !document.querySelector('.skip-link')) {
        const skip = document.createElement('a');
        skip.className = 'skip-link';
        skip.href = `#${main.id}`;
        skip.textContent = 'Skip to main content';
        document.body.prepend(skip);
    }
    const navbar = document.querySelector('.navbar');
    if (navbar && !navbar.querySelector('.nav-toggle')) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'nav-toggle';
        toggle.setAttribute('aria-label', 'Open navigation');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.innerHTML = '<span></span><span></span><span></span>';
        const brand = navbar.querySelector('.brand');
        brand?.insertAdjacentElement('afterend', toggle);
        toggle.addEventListener('click', () => {
            const open = navbar.classList.toggle('mobile-open');
            toggle.setAttribute('aria-expanded', String(open));
            toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
        });
        navbar.addEventListener('click', event => {
            if (event.target.closest('a') && navbar.classList.contains('mobile-open')) {
                navbar.classList.remove('mobile-open');
                toggle.setAttribute('aria-expanded', 'false');
                toggle.setAttribute('aria-label', 'Open navigation');
            }
        });
    }
    updateNav();
});
