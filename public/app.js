// Study Locker in the browser: the sign-in screen and your goals. The page never touches the token:
// the browser keeps it in an HTTP-only cookie and sends it with every request to this site by itself.

const $ = (selector) => document.querySelector(selector);
let mode = 'signin';                       // 'signin' or 'signup'
let generation = 0; // Discard late responses from a previous signed-in screen.
let goals = [];                            // the signed-in person's goals, newest first

function say(id, text, isError = false) {
  const element = document.getElementById(id);
  element.textContent = text;
  element.classList.toggle('error', isError);
}

// Send one request to the API (done). Gives back { ok, status, data }, and throws only when the server
// cannot be reached at all.
async function api(method, path, body) {
  const options = { method, headers: {}, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await fetch(path, options);
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

// ------------------------------------------------------------------ which screen (done)
// Ask the server who is signed in: the cookie goes along by itself, and 401 means nobody is.
async function start() {
  try {
    const { ok, data } = await api('GET', '/api/auth/me');
    if (ok) showApp(data);
    else showSignIn();
  } catch {
    showSignIn('Could not reach the server. Please try again.', true);
  }
}

function showSignIn(message = '', isError = false) {
  generation++;
  goals = [];
  $('#goals').replaceChildren();
  $('#signed-in').hidden = true;
  $('#signed-out').hidden = false;
  say('auth-message', message, isError);
  $('#email').focus();
}

function showApp({ user, expiresAt }) {
  generation++;
  goals = [];
  renderGoals();
  $('#signed-out').hidden = true;
  $('#signed-in').hidden = false;
  $('#user-name').textContent = user.name;
  $('#user-email').textContent = user.email;
  $('#session-email').textContent = user.email;
  $('#avatar').textContent = user.name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  $('#session-end').textContent = expiresAt
    ? new Date(expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : 'One hour after you signed in';
  say('goal-message', '');
  loadGoals();
}

// The token ran out, or the account is gone: back to the sign-in screen.
function sessionEnded(data) {
  goals = [];
  showSignIn(data?.error || 'Your session has ended. Please sign in again.', true);
}

// ------------------------------------------------------------------ the sign-in form
// Switch between "Sign in" and "Create account" (done).
function setMode(next) {
  mode = next;
  const signup = mode === 'signup';
  for (const button of document.querySelectorAll('.switch button')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  $('#name-field').hidden = !signup;
  $('#name').required = signup;
  $('#password-help').hidden = !signup;
  // Tells password managers whether to fill a saved password or offer a new, strong one.
  $('#password').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
  if (signup) $('#password').setAttribute('minlength', '8');
  else $('#password').removeAttribute('minlength');
  $('#auth-submit').textContent = signup ? 'Create account' : 'Sign in';
  say('auth-message', '');
}

// The browser manages the HttpOnly cookie; JavaScript never reads or stores a token.
async function submitAuth(event) {
  event.preventDefault();
  const submit = $('#auth-submit');
  if (submit.disabled) return;
  const signup = mode === 'signup';
  const body = { email: $('#email').value, password: $('#password').value };
  if (signup) body.name = $('#name').value;
  submit.disabled = true;
  for (const button of document.querySelectorAll('.switch button')) button.disabled = true;
  submit.textContent = signup ? 'Creating account…' : 'Signing in…';
  say('auth-message', '');
  try {
    const { ok, status, data } = await api('POST', signup ? '/api/auth/register' : '/api/auth/login', body);
    if (!ok) return say('auth-message', data?.error || `The server answered ${status}.`, true);
    $('#password').value = '';
    await start();
  } catch {
    say('auth-message', 'Could not reach the server. Please try again.', true);
  } finally {
    submit.disabled = false;
    for (const button of document.querySelectorAll('.switch button')) button.disabled = false;
    submit.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  }
}

// ------------------------------------------------------------------ goals (done)
async function loadGoals() {
  const current = generation;
  try {
    const { ok, status, data } = await api('GET', '/api/goals');
    if (current !== generation) return;
    if (status === 401) return sessionEnded(data);
    if (!ok) throw new Error(String(status));
    goals = data;
    renderGoals();
  } catch {
    say('goal-message', 'Could not load your goals. Please reload the page.', true);
  }
}

function renderGoals() {
  const done = goals.filter((goal) => goal.done).length;
  $('#progress').textContent = goals.length ? `${done} of ${goals.length} done` : '';
  $('#bar-fill').style.width = goals.length ? `${Math.round((done / goals.length) * 100)}%` : '0';
  $('#empty').hidden = goals.length > 0;
  $('#goals').replaceChildren(...goals.map((goal) => {
    const li = document.createElement('li');
    li.className = `goal${goal.done ? ' done' : ''}`;
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = goal.done;
    box.addEventListener('change', () => tickGoal(goal.id, box.checked));
    const body = document.createElement('span');
    body.className = 'goal-body';
    const text = document.createElement('span');
    text.className = 'goal-text';
    text.textContent = goal.text;
    const date = document.createElement('span');
    date.className = 'goal-date';
    date.textContent = `Added ${new Date(goal.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
    body.append(text, date);
    label.append(box, body);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove: ${goal.text}`);
    remove.addEventListener('click', () => removeGoal(goal.id));
    li.append(label, remove);
    return li;
  }));
}

async function addGoal(event) {
  const current = generation;
  event.preventDefault();
  const input = $('#goal-text');
  try {
    const { ok, status, data } = await api('POST', '/api/goals', { text: input.value });
    if (current !== generation) return;
    if (status === 401) return sessionEnded(data);
    if (!ok) return say('goal-message', data?.error || `The server answered ${status}.`, true);
    goals.unshift(data);
    input.value = '';
    say('goal-message', '');
    renderGoals();
  } catch {
    say('goal-message', 'Could not reach the server. Please try again.', true);
  }
}

async function tickGoal(id, done) {
  const current = generation;
  try {
    const { ok, status, data } = await api('PATCH', `/api/goals/${encodeURIComponent(id)}`, { done });
    if (current !== generation) return;
    if (status === 401) return sessionEnded(data);
    if (!ok) {
      say('goal-message', data?.error || `The server answered ${status}.`, true);
      return loadGoals();
    }
    goals = goals.map((goal) => (goal.id === id ? data : goal));
    say('goal-message', '');
    renderGoals();
  } catch {
    say('goal-message', 'Could not reach the server. Please try again.', true);
    renderGoals();
  }
}

async function removeGoal(id) {
  const current = generation;
  try {
    const { ok, status, data } = await api('DELETE', `/api/goals/${encodeURIComponent(id)}`);
    if (current !== generation) return;
    if (status === 401) return sessionEnded(data);
    if (!ok) return say('goal-message', data?.error || `The server answered ${status}.`, true);
    goals = goals.filter((goal) => goal.id !== id);
    say('goal-message', '');
    renderGoals();
  } catch {
    say('goal-message', 'Could not reach the server. Please try again.', true);
  }
}

// ------------------------------------------------------------------ wire up the controls (done)
for (const button of document.querySelectorAll('.switch button')) {
  button.addEventListener('click', () => setMode(button.dataset.mode));
}

$('#show-password').addEventListener('click', (event) => {
  const input = $('#password');
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  event.currentTarget.textContent = showing ? 'Show' : 'Hide';
  event.currentTarget.setAttribute('aria-pressed', String(!showing));
});

$('#sign-out').addEventListener('click', async () => {
  try {
    const { ok } = await api('POST', '/api/auth/logout');
    if (!ok) return say('goal-message', 'Could not sign out. Please try again.', true);
    goals = [];
    showSignIn('You are signed out.');
  } catch {
    say('goal-message', 'Could not reach the server. Please try again.', true);
  }
});

$('#delete-account').addEventListener('click', async () => {
  if (!confirm('Delete your account and all your goals? This cannot be undone.')) return;
  try {
    const { ok, status, data } = await api('DELETE', '/api/auth/me');
    if (status === 401) return sessionEnded(data);
    if (!ok) return say('goal-message', data?.error || `The server answered ${status}.`, true);
    goals = [];
    showSignIn('Your account and your goals are deleted.');
  } catch {
    say('goal-message', 'Could not reach the server. Please try again.', true);
  }
});

$('#auth-form').addEventListener('submit', submitAuth);
$('#goal-form').addEventListener('submit', addGoal);
start();
