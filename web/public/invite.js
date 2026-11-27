// What If Studio — Owner one-time invitation activation UI.
// Security invariants:
// - Never auto-activates on GET/page load (explicit user click required).
// - Reads invite token from URL fragment (#<token>) into closure memory ONLY, then scrubs location.hash immediately.
// - Never persists any secret to localStorage, sessionStorage, document.cookie, DOM text, or console logs.
// - Sends explicit POST /api/auth/invite/activate with same-origin credentials, no-referrer policy, and server-issued CSRF header.

(() => {
  try {
    const savedTheme = localStorage.getItem('whatif.theme');
    if (savedTheme === 'light' || savedTheme === 'dark') {
      document.documentElement.dataset.theme = savedTheme;
    }
    // Never keep legacy auth tokens in localStorage
    localStorage.removeItem('whatif.token');
  } catch {
    /* ignore storage errors */
  }

  const form = document.querySelector('#invite-form');
  const manualWrap = document.querySelector('#invite-manual-wrap');
  const tokenInput = document.querySelector('#invite-token-input');
  const statusEl = document.querySelector('#invite-status');
  const submitBtn = document.querySelector('#invite-activate-btn');
  const leadEl = document.querySelector('#invite-lead');
  const csrfMeta = document.querySelector('meta[name="whatif-csrf"]');
  const csrfToken = (csrfMeta?.getAttribute('content') || '').trim();

  function extractTokenFromFragment() {
    const rawHash = (window.location.hash || '').replace(/^#/, '').trim();
    if (!rawHash) return '';
    if (rawHash.includes('=')) {
      const params = new URLSearchParams(rawHash);
      return (params.get('token') || params.get('t') || '').trim();
    }
    return rawHash;
  }

  let memoryToken = extractTokenFromFragment();

  // Scrub URL fragment and any accidental query string immediately so secrets never linger in history or referrers
  if (window.location.hash || window.location.search) {
    try {
      window.history.replaceState(null, '', '/invite');
    } catch {
      /* ignore */
    }
  }

  function showStatus(message, isError = false) {
    if (!statusEl) return;
    statusEl.hidden = !message;
    statusEl.textContent = message;
    statusEl.classList.toggle('invite-error', Boolean(isError));
  }

  if (!memoryToken) {
    if (manualWrap) manualWrap.hidden = false;
    if (leadEl) {
      leadEl.textContent =
        "Aucun jeton détecté dans le lien. Colle le jeton d'invitation à usage unique ci-dessous puis clique pour activer la session.";
    }
  } else {
    if (manualWrap) manualWrap.hidden = true;
  }

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const candidate = (memoryToken || tokenInput?.value || '').trim();
    if (!candidate) {
      showStatus("Jeton d'invitation manquant.", true);
      tokenInput?.focus();
      return;
    }
    if (!csrfToken) {
      showStatus('Jeton CSRF absent : recharge la page /invite pour réessayer.', true);
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Activation…';
    }
    showStatus('', false);

    try {
      const res = await fetch('/api/auth/invite/activate', {
        method: 'POST',
        credentials: 'same-origin',
        referrerPolicy: 'no-referrer',
        headers: {
          'content-type': 'application/json',
          'x-whatif-csrf': csrfToken,
        },
        body: JSON.stringify({ token: candidate }),
      });

      // Clear secret from memory & input immediately after submission
      memoryToken = '';
      if (tokenInput) tokenInput.value = '';

      if (res.ok) {
        try {
          localStorage.removeItem('whatif.token');
        } catch {}
        showStatus('Session propriétaire activée. Redirection vers le Studio…', false);
        window.location.replace('/');
        return;
      }

      if (res.status === 403) {
        showStatus("Vérification de sécurité (Origin / CSRF) refusée. Recharge la page depuis l'origine autorisée.", true);
      } else {
        showStatus("Invitation invalide, expirée ou déjà utilisée. Demande un nouveau lien via la CLI locale.", true);
      }
      if (manualWrap) manualWrap.hidden = false;
    } catch {
      memoryToken = '';
      if (tokenInput) tokenInput.value = '';
      showStatus("Impossible de joindre le serveur pour activer l'invitation.", true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Activer l'accès propriétaire";
      }
    }
  });
})();
