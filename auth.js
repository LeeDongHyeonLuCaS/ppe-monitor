'use strict';

(() => {
  const el = id => document.getElementById(id);
  const config = window.PPE_AUTH_CONFIG || {};
  const isDemo = config.mode === 'demo';
  const isApi = config.mode === 'api';
  let busy = false;
  let viewGeneration = 0;

  function setBusy(value, action = 'login') {
    busy = value;
    el('loginButton').disabled = value;
    el('username').disabled = value;
    el('password').disabled = value;
    el('logoutButton').disabled = value;
    el('loginButton').textContent = value && action === 'login' ? '확인 중…' : '로그인';
    el('logoutButton').textContent = value && action === 'logout' ? '로그아웃 중…' : '로그아웃';
  }

  function resetPasswordVisibility() {
    el('password').type = 'password';
    el('togglePassword').textContent = '표시';
    el('togglePassword').setAttribute('aria-label', '비밀번호 표시');
    el('togglePassword').setAttribute('aria-pressed', 'false');
  }

  function resetMonitor() {
    window.PPEMonitor.reset();
  }

  function showLogin(message = '') {
    viewGeneration++;
    resetMonitor();
    el('dashboardView').hidden = true;
    el('loginView').hidden = false;
    el('loginForm').reset();
    resetPasswordVisibility();
    el('authSessionLabel').textContent = '';
    el('loginError').textContent = '';
    el('authStatus').textContent = message;
    document.title = '관리자 로그인 · 현장 시야';
  }

  function showDashboard(user) {
    viewGeneration++;
    resetMonitor();
    el('password').value = '';
    resetPasswordVisibility();
    el('loginView').hidden = true;
    el('dashboardView').hidden = false;
    el('authSessionLabel').textContent = `${user.displayName || user.username} · ${isDemo ? '테스트 로그인' : '관리자'}`;
    document.title = '현장 시야 · PPE 모니터링';
    el('dashboardTitle').focus({preventScroll: true});
    window.scrollTo(0, 0);
  }

  function validateAdmin(data) {
    const user = data && data.user;
    if (!user || typeof user.username !== 'string' || user.role !== 'admin') {
      throw new Error('ADMIN_REQUIRED');
    }
    return user;
  }

  async function api(path, options = {}) {
    const response = await fetch(`${String(config.apiBaseUrl || '').replace(/\/$/, '')}${path}`, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: {'Accept': 'application/json', ...options.headers},
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 401) throw new Error('UNAUTHORIZED');
    if (response.status === 403) throw new Error('ADMIN_REQUIRED');
    if (!response.ok) throw new Error('AUTH_UNAVAILABLE');
    return response.status === 204 ? null : response.json();
  }

  function explain(error) {
    if (error.message === 'UNAUTHORIZED') return '아이디 또는 비밀번호를 확인해 주세요.';
    if (error.message === 'ADMIN_REQUIRED') return '관리자 권한이 있는 계정으로 로그인해 주세요.';
    return '인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.';
  }

  el('togglePassword').addEventListener('click', () => {
    const reveal = el('password').type === 'password';
    el('password').type = reveal ? 'text' : 'password';
    el('togglePassword').textContent = reveal ? '숨김' : '표시';
    el('togglePassword').setAttribute('aria-label', reveal ? '비밀번호 숨김' : '비밀번호 표시');
    el('togglePassword').setAttribute('aria-pressed', String(reveal));
  });

  el('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || (!isDemo && !isApi)) return;
    if (!el('loginForm').reportValidity()) return;
    const username = el('username').value.trim();
    const password = el('password').value;
    if (!username) {
      el('loginError').textContent = '관리자 아이디를 입력하세요.';
      el('username').focus();
      return;
    }

    const generation = viewGeneration;
    el('loginError').textContent = '';
    setBusy(true);
    try {
      let user;
      if (isDemo) {
        // These public sample credentials are never used for real authentication.
        if (username !== 'admin' || password !== 'demo1234') throw new Error('UNAUTHORIZED');
        user = {username: 'admin', displayName: '관리자', role: 'admin'};
      } else {
        user = validateAdmin(await api('/api/auth/login', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({username, password}),
        }));
      }
      if (generation === viewGeneration) showDashboard(user);
    } catch (error) {
      if (generation !== viewGeneration) return;
      el('loginError').textContent = explain(error);
      el('password').value = '';
      el('authStatus').textContent = '로그인되지 않았습니다.';
    } finally {
      setBusy(false);
      if (!el('loginView').hidden && el('loginError').textContent) el('password').focus();
    }
  });

  el('logoutButton').addEventListener('click', async () => {
    if (busy) return;
    // Stop camera tracks and sample updates before awaiting the server.
    resetMonitor();
    setBusy(true, 'logout');
    try {
      if (isApi) {
        try {
          await api('/api/auth/logout', {method: 'POST'});
        } catch (error) {
          if (error.message !== 'UNAUTHORIZED') throw error;
        }
      }
      showLogin('로그아웃되었습니다. 다시 로그인해 주세요.');
    } catch {
      showLogin('이 화면은 종료됐지만 서버의 로그아웃을 확인하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
      el('username').focus();
      window.scrollTo(0, 0);
    }
  });

  // Recheck a real session when the tab returns to the foreground.
  async function checkSession() {
    if (!isApi || busy) return;
    const generation = viewGeneration;
    setBusy(true);
    try {
      const user = validateAdmin(await api('/api/auth/session'));
      if (generation === viewGeneration && el('dashboardView').hidden) showDashboard(user);
    } catch (error) {
      if (generation === viewGeneration) {
        showLogin(error.message === 'UNAUTHORIZED'
          ? '로그인이 필요합니다. 관리자 계정으로 로그인하세요.'
          : explain(error));
      }
    } finally {
      setBusy(false);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !el('dashboardView').hidden) checkSession();
  });

  showLogin();
  if (isApi) checkSession();
  else if (!isDemo) {
    setBusy(true);
    el('loginError').textContent = '인증 설정을 확인해 주세요. 관리자에게 문의하세요.';
  }
})();
