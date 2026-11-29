const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'auth.js'), 'utf8');
const admin = { user: { username: 'operator', displayName: '관리자', role: 'admin' } };
const response = (status, body) => ({
  status, ok: status >= 200 && status < 300, json: async () => body,
});
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(mode = 'demo', respond = () => response(401)) {
  const elements = new Map();
  const events = new Map();
  let resets = 0;
  const requests = [];

  function el(id) {
    if (['authDemoNotice', 'demoCredentials', 'fillDemoAccount'].includes(id)) return null;
    if (elements.has(id)) return elements.get(id);
    const element = {
      value: '', textContent: '', hidden: id === 'dashboardView', disabled: false,
      type: id === 'password' ? 'password' : 'text', attributes: {}, handlers: {},
      addEventListener(name, handler) { this.handlers[name] = handler; },
      setAttribute(name, value) { this.attributes[name] = value; },
      focus() {},
      reportValidity() { return true; },
      reset() { el('username').value = ''; el('password').value = ''; },
      async emit(name) { await this.handlers[name]({ preventDefault() {} }); },
    };
    elements.set(id, element);
    return element;
  }

  vm.runInNewContext(source, {
    window: { PPE_AUTH_CONFIG: { mode, apiBaseUrl: '' }, PPEMonitor: { reset() { resets++; } }, scrollTo() {} },
    document: { getElementById: el, addEventListener(name, fn) { events.set(name, fn); } },
    AbortSignal,
    fetch: async (url, options) => {
      requests.push({ url, options });
      return respond(url, options);
    },
  });

  return {
    el, requests, events, get resets() { return resets; },
    async login(username, password) {
      el('username').value = username;
      el('password').value = password;
      await el('loginForm').emit('submit');
    },
  };
}

test('demo rejects an incorrect password and clears it', async () => {
  const app = setup();
  assert.equal(app.el('dashboardView').hidden, true);
  await app.login('admin', 'incorrect');
  assert.equal(app.el('dashboardView').hidden, true);
  assert.match(app.el('loginError').textContent, /아이디 또는 비밀번호/);
  assert.equal(app.el('password').value, '');
  assert.equal(app.requests.length, 0);
});

test('demo login and logout reset the monitor and leave no password in the form', async () => {
  const app = setup();
  await app.login('admin', 'demo1234');
  assert.equal(app.el('dashboardView').hidden, false);
  assert.equal(app.el('loginView').hidden, true);
  assert.equal(app.el('password').value, '');
  assert.match(app.el('authSessionLabel').textContent, /테스트 로그인/);
  const before = app.resets;
  await app.el('logoutButton').emit('click');
  assert.ok(app.resets > before);
  assert.equal(app.el('dashboardView').hidden, true);
  assert.equal(app.el('username').value, '');
});

test('API mode never accepts the public demo credentials on a 401 response', async () => {
  const app = setup('api');
  await flush();
  await app.login('admin', 'demo1234');
  assert.equal(app.el('dashboardView').hidden, true);
  assert.equal(app.requests[1].url, '/api/auth/login');
});

test('API mode refuses a successful login response without administrator privileges', async () => {
  const app = setup('api', url => url.endsWith('/session')
    ? response(401) : response(200, { user: { username: 'viewer', role: 'viewer' } }));
  await flush();
  await app.login('viewer', 'example-password');
  assert.equal(app.el('dashboardView').hidden, true);
  assert.match(app.el('loginError').textContent, /관리자 권한/);
});

test('API requests include session cookies and logout closes the dashboard', async () => {
  const app = setup('api', url => {
    if (url.endsWith('/session')) return response(401);
    if (url.endsWith('/logout')) return response(204);
    return response(200, admin);
  });
  await flush();
  await app.login('operator', 'example-password');
  assert.equal(app.el('dashboardView').hidden, false);
  const login = app.requests.find(r => r.url.endsWith('/login'));
  assert.equal(login.options.credentials, 'include');
  assert.equal(JSON.parse(login.options.body).username, 'operator');
  await app.el('logoutButton').emit('click');
  assert.equal(app.el('dashboardView').hidden, true);
  assert.equal(app.requests.at(-1).options.method, 'POST');
});

test('restoring a valid administrator session opens the dashboard', async () => {
  const app = setup('api', () => response(200, admin));
  await flush();
  assert.equal(app.el('dashboardView').hidden, false);
});

test('unreachable server fails closed instead of falling back to demo mode', async () => {
  const app = setup('api', () => { throw new Error('Network failure'); });
  await flush();
  await app.login('admin', 'demo1234');
  assert.equal(app.el('dashboardView').hidden, true);
  assert.match(app.el('loginError').textContent, /인증 서버/);
});

test('invalid authentication configuration disables login', () => {
  const app = setup('invalid');
  assert.equal(app.el('dashboardView').hidden, true);
  assert.equal(app.el('loginButton').disabled, true);
  assert.match(app.el('loginError').textContent, /인증 설정/);
});
