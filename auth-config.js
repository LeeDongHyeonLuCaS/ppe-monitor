'use strict';

// Demo mode previews the UI only. It does not protect the page or any API.
// Use mode: 'api' only after the backend implements the contract in AUTH.md.
// apiBaseUrl: '' uses the current origin; an explicit HTTPS origin can be used
// for a separate backend. Never place real passwords, API keys, or tokens here.
window.PPE_AUTH_CONFIG = Object.freeze({
  mode: 'demo',
  apiBaseUrl: '',
});
