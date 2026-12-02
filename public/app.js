// TunnelSnap Client Application Logic
(function () {
  'use strict';

  // Backend URL Configuration (Render Backend on Vercel static hosting, Same-Origin on Ubuntu/Localhost)
  const isVercelHost = window.location.hostname.endsWith('.vercel.app');
  const metaApiUrl = document.querySelector('meta[name="tunnelsnap-api"]')?.getAttribute('content') || '';
  const storedApiUrl = localStorage.getItem('tunnelsnap_api_url') || '';
  const API_BASE_URL = (window.TUNNELSNAP_API_URL || storedApiUrl || (isVercelHost ? metaApiUrl : '') || '').replace(/\/+$/, '');

  function apiUrl(path) {
    return `${API_BASE_URL}${path}`;
  }

  function wsBaseUrl() {
    if (API_BASE_URL) {
      return API_BASE_URL.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    }
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${window.location.host}`;
  }

  // Authentication State
  let currentUser = null; // { name: '', email: '', freePasses: 10, loggedIn: false }
  let authMode = 'login'; // 'login' | 'signup'

  // Tunnel State
  let selectedPort = 3000;
  let selectedMinutes = 5;
  let selectedPrice = 0;
  let currentSession = null;
  let countdownTimer = null;
  let totalSessionSecs = 300;
  let remainingSecs = 0;
  const activeTunnels = new Map(); // sessionId -> sessionData
  const multiTunnelsBar = document.getElementById('multiTunnelsBar');

  // DOM Elements - Nav & Auth States
  const navLoggedOut = document.getElementById('navLoggedOut');
  const navLoggedIn = document.getElementById('navLoggedIn');
  const navCreditsBadge = document.getElementById('navCreditsBadge');
  const navCreditsText = document.getElementById('navCreditsText');
  const navUserName = document.getElementById('navUserName');
  const btnLogout = document.getElementById('btnLogout');
  const btnNavGetFree = document.getElementById('btnNavGetFree');
  const btnOpenLogin = document.getElementById('btnOpenLogin');
  const btnOpenSignup = document.getElementById('btnOpenSignup');
  const btnHeroCta = document.getElementById('btnHeroCta');

  // Console Locked vs Unlocked
  const consoleLockedCard = document.getElementById('consoleLockedCard');
  const consoleUnlockedWrapper = document.getElementById('consoleUnlockedWrapper');
  const btnLockedLogin = document.getElementById('btnLockedLogin');
  const btnLockedSignup = document.getElementById('btnLockedSignup');
  const userDisplayName = document.getElementById('userDisplayName');
  const activePassCountLabel = document.getElementById('activePassCountLabel');
  const trialPassCountText = document.getElementById('trialPassCountText');
  const trialBarFill = document.getElementById('trialBarFill');
  const btnRefreshHealth = document.getElementById('btnRefreshHealth');

  // Port Controls
  const portInput = document.getElementById('portInput');
  const btnPingLocal = document.getElementById('btnPingLocal');
  const portStatusBadge = document.getElementById('portStatusBadge');
  const statusIcon = document.getElementById('statusIcon');
  const statusText = document.getElementById('statusText');
  const portChips = document.querySelectorAll('.port-chip');

  // Pricing & Launch
  const priceOptions = document.querySelectorAll('.price-option');
  const badge5min = document.getElementById('badge5min');
  const price5min = document.getElementById('price5min');
  const btnLaunchTunnel = document.getElementById('btnLaunchTunnel');
  const btnLaunchText = document.getElementById('btnLaunchText');
  const btnPricingFreeCta = document.getElementById('btnPricingFreeCta');

  // Active Session Elements
  const activeSessionCard = document.getElementById('activeSessionCard');
  const sessionPlanLabel = document.getElementById('sessionPlanLabel');
  const liveTimerDigits = document.getElementById('liveTimerDigits');
  const liveTimerFill = document.getElementById('liveTimerFill');
  const btnAdd5Min = document.getElementById('btnAdd5Min');
  const btnAdd15Min = document.getElementById('btnAdd15Min');
  const btnRevokeAccess = document.getElementById('btnRevokeAccess');

  const liveQrTarget = document.getElementById('liveQrTarget');
  const btnSaveQrPng = document.getElementById('btnSaveQrPng');
  const btnFullscreenModal = document.getElementById('btnFullscreenModal');

  const publicUrlStr = document.getElementById('publicUrlStr');
  const btnCopyPublicUrl = document.getElementById('btnCopyPublicUrl');
  const copyBtnLabel = document.getElementById('copyBtnLabel');
  const btnOpenExternal = document.getElementById('btnOpenExternal');
  const btnNativeShare = document.getElementById('btnNativeShare');
  const curlSnippetCode = document.getElementById('curlSnippetCode');
  const btnCopyCurl = document.getElementById('btnCopyCurl');

  // Dual-Mode Elements
  const tabModeBrowserRelay = document.getElementById('tabModeBrowserRelay');
  const tabModeTerminal = document.getElementById('tabModeTerminal');
  const panelBrowserRelay = document.getElementById('panelBrowserRelay');
  const panelTerminalCommand = document.getElementById('panelTerminalCommand');
  const relayPingDot = document.getElementById('relayPingDot');
  const relayStatusText = document.getElementById('relayStatusText');
  const relayTrafficCounter = document.getElementById('relayTrafficCounter');
  const terminalCmdTitle = document.getElementById('terminalCmdTitle');
  const btnCopyTerminalCmd = document.getElementById('btnCopyTerminalCmd');
  const terminalSnippetCode = document.getElementById('terminalSnippetCode');
  const btnCopyNpxCmd = document.getElementById('btnCopyNpxCmd');

  // WebSocket Relay State (per-sessionId for multi-tunnel support)
  const relaySockets = new Map();
  const relayRequestCounts = new Map();
  const relayStatuses = new Map();

  // Expired Card
  const expiredSessionCard = document.getElementById('expiredSessionCard');
  const btnRestartSession = document.getElementById('btnRestartSession');

  // Payment Modal
  const paymentModal = document.getElementById('paymentModal');
  const btnClosePaymentModal = document.getElementById('btnClosePaymentModal');
  const payPlanName = document.getElementById('payPlanName');
  const payAmountVal = document.getElementById('payAmountVal');
  const payBtnAmountText = document.getElementById('payBtnAmountText');
  const upiQrTarget = document.getElementById('upiQrTarget');
  const btnRazorpayPay = document.getElementById('btnRazorpayPay');
  const btnSimulatePayment = document.getElementById('btnSimulatePayment');
  const gatewayStatusPill = document.getElementById('gatewayStatusPill');
  const gatewayStatusText = document.getElementById('gatewayStatusText');
  let currentPaymentConfig = null;
  let activePaymentOrder = null;

  // Auth Modal Elements
  const authModal = document.getElementById('authModal');
  const btnCloseAuthModal = document.getElementById('btnCloseAuthModal');
  const authModalTitle = document.getElementById('authModalTitle');
  const authModalSubtitle = document.getElementById('authModalSubtitle');
  const authErrorAlert = document.getElementById('authErrorAlert');
  const tabModeLogin = document.getElementById('tabModeLogin');
  const tabModeSignup = document.getElementById('tabModeSignup');
  const authNameField = document.getElementById('authNameField');
  const authName = document.getElementById('authName');
  const authEmail = document.getElementById('authEmail');
  const authPhoneField = document.getElementById('authPhoneField');
  const authPhone = document.getElementById('authPhone');
  const authRoleField = document.getElementById('authRoleField');
  const authRole = document.getElementById('authRole');
  const authPassword = document.getElementById('authPassword');
  const authConfirmField = document.getElementById('authConfirmField');
  const authConfirmPassword = document.getElementById('authConfirmPassword');
  const authLinksRow = document.getElementById('authLinksRow');
  const btnSubmitAuth = document.getElementById('btnSubmitAuth');
  const btnGoogleLogin = document.getElementById('btnGoogleLogin');
  const btnGoogleText = document.getElementById('btnGoogleText');
  const authSwitchPrompt = document.getElementById('authSwitchPrompt');
  const linkSwitchMode = document.getElementById('linkSwitchMode');

  // Fullscreen QR Modal
  const fullscreenQrModal = document.getElementById('fullscreenQrModal');
  const btnCloseFullscreenQr = document.getElementById('btnCloseFullscreenQr');
  const fsQrContainer = document.getElementById('fsQrContainer');
  const fsUrlText = document.getElementById('fsUrlText');
  const fsTimerClock = document.getElementById('fsTimerClock');

  // Legal & Compliance Modal (Pixorva)
  const legalModal = document.getElementById('legalModal');
  const btnCloseLegalModal = document.getElementById('btnCloseLegalModal');
  const btnCloseLegalBottom = document.getElementById('btnCloseLegalBottom');
  const legalModalTitle = document.getElementById('legalModalTitle');
  const tabLegalTerms = document.getElementById('tabLegalTerms');
  const tabLegalPrivacy = document.getElementById('tabLegalPrivacy');
  const tabLegalRefund = document.getElementById('tabLegalRefund');
  const tabLegalContact = document.getElementById('tabLegalContact');
  const viewLegalTerms = document.getElementById('viewLegalTerms');
  const viewLegalPrivacy = document.getElementById('viewLegalPrivacy');
  const viewLegalRefund = document.getElementById('viewLegalRefund');
  const viewLegalContact = document.getElementById('viewLegalContact');

  // Toast
  const toast = document.getElementById('toast');

  // Custom UI Confirmation & Alert Dialog Elements (Zero Browser Popups)
  const confirmModal = document.getElementById('confirmModal');
  const confirmIcon = document.getElementById('confirmIcon');
  const confirmTitle = document.getElementById('confirmTitle');
  const confirmDesc = document.getElementById('confirmDesc');
  const btnConfirmCancel = document.getElementById('btnConfirmCancel');
  const btnConfirmAction = document.getElementById('btnConfirmAction');
  let confirmCallback = null;

  function showConfirmDialog({
    icon = '',
    title = 'Are you sure?',
    message = 'Please confirm this action.',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    isDanger = false,
    onConfirm = null
  } = {}) {
    if (!confirmModal) return;

    if (confirmIcon) {
      if (icon) {
        confirmIcon.textContent = icon;
        confirmIcon.style.display = 'block';
      } else {
        confirmIcon.style.display = 'none';
      }
    }
    if (confirmTitle) confirmTitle.textContent = title;
    if (confirmDesc) confirmDesc.textContent = message;
    if (btnConfirmCancel) {
      btnConfirmCancel.textContent = cancelText;
      btnConfirmCancel.style.display = 'block';
    }
    if (btnConfirmAction) {
      btnConfirmAction.textContent = confirmText;
      btnConfirmAction.className = isDanger ? 'confirm-btn-action danger' : 'confirm-btn-action';
    }

    confirmCallback = onConfirm;
    confirmModal.classList.add('active');
  }

  function showAlertDialog({
    icon = '',
    title = 'Notice',
    message = '',
    okText = 'Got It'
  } = {}) {
    if (!confirmModal) return;

    if (confirmIcon) {
      if (icon) {
        confirmIcon.textContent = icon;
        confirmIcon.style.display = 'block';
      } else {
        confirmIcon.style.display = 'none';
      }
    }
    if (confirmTitle) confirmTitle.textContent = title;
    if (confirmDesc) confirmDesc.textContent = message;
    if (btnConfirmCancel) {
      btnConfirmCancel.style.display = 'none';
    }
    if (btnConfirmAction) {
      btnConfirmAction.textContent = okText;
      btnConfirmAction.className = 'confirm-btn-action';
    }

    confirmCallback = null;
    confirmModal.classList.add('active');
  }

  function closeConfirmModal() {
    if (confirmModal) confirmModal.classList.remove('active');
    confirmCallback = null;
  }

  // Initialize
  let googleClientId = '';

  async function loadAuthConfig() {
    try {
      const res = await fetch(apiUrl('/api/auth/config'));
      if (res.ok) {
        const data = await res.json();
        googleClientId = data.googleClientId || '';
      }
    } catch (e) {}
  }

  async function init() {
    if (window.tunnelSnapDesktop) {
      document.body.classList.add('is-desktop-app');
    }
    loadUserState();
    loadAuthConfig();
    loadPaymentConfig();
    setupEventListeners();
    await checkExistingSession();
    checkTargetHealth();
    checkLegalHash();
    handleDesktopBrowserAuthPage();
  }

  // When opened in system Chrome/Safari from Desktop App (?desktop_auth=1&cb_port=...)
  function handleDesktopBrowserAuthPage() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('desktop_auth') !== '1') return;
    const mode = params.get('mode') === 'signup' ? 'signup' : 'login';
    const cbPort = parseInt(params.get('cb_port'), 10);
    if (!cbPort) return;

    window.__desktopAuthCallbackPort = cbPort;
    openAuthModal(mode);
    if (authModalSubtitle) {
      authModalSubtitle.textContent = 'Sign in with your Google account here to unlock the TunnelSnap Desktop App.';
    }
  }

  // Load User Authentication State
  function loadUserState() {
    const saved = localStorage.getItem('tunnelsnap_current_user');
    if (saved) {
      try {
        currentUser = JSON.parse(saved);
      } catch (e) {
        currentUser = null;
      }
    }

    renderAuthState();
  }

  // Render UI depending on whether user is logged in
  function renderAuthState() {
    if (currentUser && currentUser.loggedIn) {
      // Logged in: Unlocked Console
      navLoggedOut.style.display = 'none';
      navLoggedIn.style.display = 'flex';
      consoleLockedCard.style.display = 'none';
      consoleUnlockedWrapper.style.display = 'block';

      navUserName.textContent = currentUser.name || currentUser.email.split('@')[0];
      userDisplayName.textContent = currentUser.name || currentUser.email.split('@')[0];

      updateCreditsDisplay();
    } else {
      // Logged out: Locked Console
      navLoggedOut.style.display = 'flex';
      navLoggedIn.style.display = 'none';
      consoleLockedCard.style.display = 'block';
      consoleUnlockedWrapper.style.display = 'none';
    }
  }

  function updateCreditsDisplay() {
    if (navCreditsText) navCreditsText.textContent = '100% Free Unlimited';
    if (activePassCountLabel) activePassCountLabel.textContent = 'Unlimited Free Access';
    if (trialPassCountText) trialPassCountText.textContent = 'All durations (5m – 3h) unlocked';
    if (trialBarFill) trialBarFill.style.width = '100%';

    if (badge5min) {
      badge5min.textContent = 'FREE';
      badge5min.className = 'opt-badge free-badge';
    }
    if (price5min) price5min.textContent = 'FREE';
    const opt5 = document.querySelector('.price-option[data-minutes="5"]');
    if (opt5) opt5.dataset.price = '0';

    updateLaunchButtonText();
  }

  function updateLaunchButtonText() {
    if (!btnLaunchText || !btnLaunchTunnel) return;
    btnLaunchText.textContent = `Launch ${selectedMinutes}-Min Free Tunnel ->`;
    btnLaunchTunnel.style.background = 'linear-gradient(135deg, #e11d48, #be123c)';
  }

  // Open Auth Modal in specific mode
  function openAuthModal(mode = 'login') {
    authMode = mode;
    hideAuthError();

    const googleBox = document.getElementById('googleFallbackBox');
    if (googleBox) googleBox.style.display = 'none';
    if (authPassword) authPassword.value = '';
    if (authConfirmPassword) authConfirmPassword.value = '';

    const authCard = authModal ? authModal.querySelector('.auth-modal-card') : null;
    const authRow1 = document.getElementById('authRow1');

    if (mode === 'signup') {
      if (authCard) {
        authCard.classList.remove('mode-login');
        authCard.classList.add('mode-signup');
      }
      tabModeSignup.classList.add('active');
      tabModeLogin.classList.remove('active');
      authModalTitle.textContent = 'Create Free Account';
      authModalSubtitle.textContent = 'Sign up to unlock unlimited free localhost tunnels.';
      
      // Show Signup Fields
      if (authRow1) authRow1.style.display = 'grid';
      if (authNameField) authNameField.style.display = 'flex';
      if (authPhoneField) authPhoneField.style.display = 'flex';
      if (authRoleField) authRoleField.style.display = 'flex';
      if (authConfirmField) authConfirmField.style.display = 'flex';
      if (authLinksRow) authLinksRow.style.display = 'none';

      btnSubmitAuth.textContent = 'Create Free Account ->';
      btnGoogleText.textContent = 'Sign up with Google';
      
      if (authSwitchPrompt) authSwitchPrompt.textContent = 'Already have an account?';
      if (linkSwitchMode) linkSwitchMode.textContent = 'Log in here';
    } else {
      if (authCard) {
        authCard.classList.remove('mode-signup');
        authCard.classList.add('mode-login');
      }
      tabModeLogin.classList.add('active');
      tabModeSignup.classList.remove('active');
      authModalTitle.textContent = 'Welcome Back';
      authModalSubtitle.textContent = 'Log in to unlock your free developer console.';
      
      // Hide Signup Fields
      const resetForm = document.getElementById('resetPasswordForm');
    const mainAuthForm = document.getElementById('authForm');
    if (resetForm) resetForm.style.display = 'none';
    if (mainAuthForm) mainAuthForm.style.display = 'flex';
    if (authRow1) authRow1.style.display = 'none';
      if (authNameField) authNameField.style.display = 'none';
      if (authPhoneField) authPhoneField.style.display = 'none';
      if (authRoleField) authRoleField.style.display = 'none';
      if (authConfirmField) authConfirmField.style.display = 'none';
      if (authLinksRow) authLinksRow.style.display = 'flex';

      btnSubmitAuth.textContent = 'Log In to Console ->';
      btnGoogleText.textContent = 'Continue with Google';

      if (authSwitchPrompt) authSwitchPrompt.textContent = "Don't have an account?";
      if (linkSwitchMode) linkSwitchMode.textContent = 'Create a free account';
    }

    authModal.classList.add('active');
  }

  function showAuthError(msg) {
    if (authErrorAlert) {
      authErrorAlert.textContent = msg;
      authErrorAlert.style.display = 'block';
    }
  }

  function hideAuthError() {
    if (authErrorAlert) {
      authErrorAlert.style.display = 'none';
      authErrorAlert.textContent = '';
    }
  }

  // Perform Login or Signup against backend /api/auth/*
  async function handleAuthSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    hideAuthError();

    const email = authEmail ? authEmail.value.trim() : '';
    const password = authPassword ? authPassword.value : '';

    if (!email || !email.includes('@') || !email.includes('.')) {
      showAuthError('Please enter a valid email address.');
      if (authEmail) authEmail.focus();
      return;
    }

    if (!password || password.length < 6) {
      showAuthError('Password must be at least 6 characters.');
      if (authPassword) authPassword.focus();
      return;
    }

    if (authMode === 'signup') {
      const name = authName ? authName.value.trim() : '';
      const rawPhone = authPhone ? authPhone.value.trim() : '';
      const cleanPhone = rawPhone.replace(/\D/g, '');
      const role = authRole ? authRole.value : 'Developer';
      const confirmPw = authConfirmPassword ? authConfirmPassword.value : '';

      if (!name || name.length < 2) {
        showAuthError('Please enter your full name (at least 2 characters).');
        if (authName) authName.focus();
        return;
      }

      if (!cleanPhone || cleanPhone.length < 10) {
        showAuthError('Please enter a valid 10-digit mobile number.');
        if (authPhone) authPhone.focus();
        return;
      }

      if (password !== confirmPw) {
        showAuthError('Passwords do not match. Please re-enter your password.');
        if (authConfirmPassword) authConfirmPassword.focus();
        return;
      }

      try {
        btnSubmitAuth.disabled = true;
        const res = await fetch(apiUrl('/api/auth/signup'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, phone: cleanPhone, role, password })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          showAuthError(data.error || 'Could not create account.');
          return;
        }

        if (window.__desktopAuthCallbackPort) {
        try {
          await fetch(`http://127.0.0.1:${window.__desktopAuthCallbackPort}/auth-done`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          });
          showAlertDialog({
            title: 'Signed In to TunnelSnap Desktop!',
            message: 'You can close this browser tab and return to the TunnelSnap Desktop App.'
          });
          authModal.classList.remove('active');
          return;
        } catch (cbErr) {}
      }

      currentUser = data.user;
        localStorage.setItem('tunnelsnap_current_user', JSON.stringify(currentUser));
        if (data.token) localStorage.setItem('tunnelsnap_auth_token', data.token);
        authModal.classList.remove('active');
        renderAuthState();

        showToast(`Account Created! Welcome, ${currentUser.name}. Unlimited free tunneling unlocked!`);
        const consoleEl = document.getElementById('console');
        if (consoleEl) consoleEl.scrollIntoView({ behavior: 'smooth' });
      } catch (err) {
        showAuthError('Unable to reach authentication server. Please try again.');
      } finally {
        btnSubmitAuth.disabled = false;
      }

    } else {
      try {
        btnSubmitAuth.disabled = true;
        const res = await fetch(apiUrl('/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          showAuthError(data.error || 'Invalid email or password.');
          return;
        }

        if (window.__desktopAuthCallbackPort) {
        try {
          await fetch(`http://127.0.0.1:${window.__desktopAuthCallbackPort}/auth-done`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          });
          showAlertDialog({
            title: 'Signed In to TunnelSnap Desktop!',
            message: 'You can close this browser tab and return to the TunnelSnap Desktop App.'
          });
          authModal.classList.remove('active');
          return;
        } catch (cbErr) {}
      }

      currentUser = data.user;
        localStorage.setItem('tunnelsnap_current_user', JSON.stringify(currentUser));
        if (data.token) localStorage.setItem('tunnelsnap_auth_token', data.token);
        authModal.classList.remove('active');
        renderAuthState();

        showToast(`Welcome back, ${currentUser.name}! Console unlocked.`);
        const consoleEl = document.getElementById('console');
        if (consoleEl) consoleEl.scrollIntoView({ behavior: 'smooth' });
      } catch (err) {
        showAuthError('Unable to reach authentication server. Please try again.');
      } finally {
        btnSubmitAuth.disabled = false;
      }
    }
  }

  async function completeGoogleAuth(payload) {
    hideAuthError();
    try {
      const res = await fetch(apiUrl('/api/auth/google'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, mode: authMode })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showAuthError(data.error || 'Google authentication failed.');
        if (data.code === 'GOOGLE_ACCOUNT_NOT_FOUND') {
          openAuthModal('signup');
          showAuthError(data.error);
        } else if (data.code === 'GOOGLE_ACCOUNT_EXISTS') {
          openAuthModal('login');
          showAuthError(data.error);
        }
        return;
      }

      if (window.__desktopAuthCallbackPort) {
        try {
          await fetch(`http://127.0.0.1:${window.__desktopAuthCallbackPort}/auth-done`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          });
          showAlertDialog({
            title: 'Signed In to TunnelSnap Desktop!',
            message: 'You can close this browser tab and return to the TunnelSnap Desktop App.'
          });
          authModal.classList.remove('active');
          return;
        } catch (cbErr) {}
      }

      currentUser = data.user;
      localStorage.setItem('tunnelsnap_current_user', JSON.stringify(currentUser));
      if (data.token) localStorage.setItem('tunnelsnap_auth_token', data.token);
      authModal.classList.remove('active');
      renderAuthState();

      if (data.needsProfileSetup) {
        openProfileModal(true);
      } else {
        showToast(`Welcome back, ${currentUser.name}! Signed in with Google.`);
        const consoleEl = document.getElementById('console');
        if (consoleEl) consoleEl.scrollIntoView({ behavior: 'smooth' });
      }
    } catch (err) {
      showAuthError('Unable to reach authentication server for Google Sign-In.');
    }
  }

  // Profile Settings & Google Profile Completion Modal
  const profileModal = document.getElementById('profileModal');
  const btnCloseProfileModal = document.getElementById('btnCloseProfileModal');
  const profileModalTitle = document.getElementById('profileModalTitle');
  const profileModalSubtitle = document.getElementById('profileModalSubtitle');
  const profileErrorAlert = document.getElementById('profileErrorAlert');
  const profileForm = document.getElementById('profileForm');
  const profileEmail = document.getElementById('profileEmail');
  const profileName = document.getElementById('profileName');
  const profilePhone = document.getElementById('profilePhone');
  const profileRole = document.getElementById('profileRole');
  const profilePasses = document.getElementById('profilePasses');
  const btnSaveProfile = document.getElementById('btnSaveProfile');
  let profileSetupRequired = false;

  function openProfileModal(isOnboarding = false) {
    if (!currentUser || !profileModal) return;
    profileSetupRequired = isOnboarding;
    if (profileErrorAlert) {
      profileErrorAlert.style.display = 'none';
      profileErrorAlert.textContent = '';
    }
    if (profileModalTitle) {
      profileModalTitle.textContent = isOnboarding ? 'Complete Your Profile' : 'Profile Settings';
    }
    if (profileModalSubtitle) {
      profileModalSubtitle.textContent = isOnboarding
        ? 'One quick step — add your mobile number & developer role to finish Google sign-up.'
        : 'Manage your TunnelSnap account details and developer role.';
    }
    if (btnCloseProfileModal) {
      btnCloseProfileModal.style.display = isOnboarding ? 'none' : 'block';
    }
    if (profileEmail) profileEmail.value = currentUser.email || '';
    if (profileName) profileName.value = currentUser.name || '';
    if (profilePhone) profilePhone.value = (currentUser.phone || '').replace(/^\+91\s*/, '');
    if (profileRole && currentUser.role) profileRole.value = currentUser.role;
    if (profilePasses) profilePasses.value = 'Free Unlimited (Up to 3h)';
    if (btnSaveProfile) {
      btnSaveProfile.textContent = isOnboarding ? 'Complete Setup & Launch ->' : 'Save Profile Changes ->';
    }
    profileModal.classList.add('active');
    if (isOnboarding && profilePhone) profilePhone.focus();
  }

  async function handleProfileSave(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!currentUser) return;
    if (profileErrorAlert) profileErrorAlert.style.display = 'none';

    const name = profileName ? profileName.value.trim() : '';
    const rawPhone = profilePhone ? profilePhone.value.trim() : '';
    const cleanPhone = rawPhone.replace(/\D/g, '');
    const role = profileRole ? profileRole.value : 'Frontend Developer';

    if (!name || name.length < 2) {
      if (profileErrorAlert) {
        profileErrorAlert.textContent = 'Please enter your full name (at least 2 characters).';
        profileErrorAlert.style.display = 'block';
      }
      return;
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      if (profileErrorAlert) {
        profileErrorAlert.textContent = 'Please enter a valid 10-digit mobile number.';
        profileErrorAlert.style.display = 'block';
      }
      return;
    }

    try {
      if (btnSaveProfile) btnSaveProfile.disabled = true;
      const res = await fetch(apiUrl('/api/auth/profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentUser.email, name, phone: cleanPhone, role })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (profileErrorAlert) {
          profileErrorAlert.textContent = data.error || 'Could not save profile.';
          profileErrorAlert.style.display = 'block';
        }
        return;
      }

      if (window.__desktopAuthCallbackPort) {
        try {
          await fetch(`http://127.0.0.1:${window.__desktopAuthCallbackPort}/auth-done`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          });
          showAlertDialog({
            title: 'Signed In to TunnelSnap Desktop!',
            message: 'You can close this browser tab and return to the TunnelSnap Desktop App.'
          });
          authModal.classList.remove('active');
          return;
        } catch (cbErr) {}
      }

      currentUser = data.user;
      localStorage.setItem('tunnelsnap_current_user', JSON.stringify(currentUser));
      renderAuthState();
      profileModal.classList.remove('active');
      showToast(profileSetupRequired
        ? `Welcome, ${currentUser.name}! Unlimited free tunneling is active!`
        : 'Profile settings updated!');

      if (profileSetupRequired) {
        const consoleEl = document.getElementById('console');
        if (consoleEl) consoleEl.scrollIntoView({ behavior: 'smooth' });
      }
      profileSetupRequired = false;
    } catch (err) {
      if (profileErrorAlert) {
        profileErrorAlert.textContent = 'Unable to reach server. Please try again.';
        profileErrorAlert.style.display = 'block';
      }
    } finally {
      if (btnSaveProfile) btnSaveProfile.disabled = false;
    }
  }

  // Handle Logout (Custom UI Dialog - Zero Browser Popups)
  function handleLogout() {
    showConfirmDialog({
      title: 'Log Out of TunnelSnap?',
      message: 'Are you sure you want to log out? Your developer console will be locked until you log in again.',
      confirmText: 'Log Out',
      isDanger: true,
      onConfirm: () => {
        currentUser = null;
        localStorage.removeItem('tunnelsnap_current_user');
        renderAuthState();
        showToast('Logged out successfully. Console is locked.');
      }
    });
  }

  function saveActiveTunnelsToStorage() {
    try {
      const list = Array.from(activeTunnels.values());
      if (list.length > 0) {
        localStorage.setItem('tunnelsnap_active_sessions', JSON.stringify(list));
        if (currentSession) {
          localStorage.setItem('tunnelsnap_active_session', JSON.stringify(currentSession));
        }
      } else {
        localStorage.removeItem('tunnelsnap_active_sessions');
        localStorage.removeItem('tunnelsnap_active_session');
      }
    } catch (e) {}
  }

  function formatTunnelShortTime(secs) {
    const s = Math.max(0, Math.floor(secs));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function renderMultiTunnelsBar() {
    if (!multiTunnelsBar) return;
    if (activeTunnels.size === 0) {
      multiTunnelsBar.style.display = 'none';
      multiTunnelsBar.innerHTML = '';
      return;
    }

    multiTunnelsBar.style.display = 'flex';
    multiTunnelsBar.innerHTML = '';

    activeTunnels.forEach((t) => {
      const isCurrent = currentSession && currentSession.sessionId === t.sessionId;
      const st = relayStatuses.get(t.sessionId);
      const isLive = st && st.status === 'live';
      const rem = t.expiresAt ? Math.max(0, Math.round((t.expiresAt - Date.now()) / 1000)) : (t.remainingSeconds || 0);

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `tunnel-tab-pill${isCurrent ? ' active' : ''}`;
      pill.innerHTML = `<span class="tunnel-tab-dot${isLive ? '' : ' offline'}"></span><span>:${t.targetPort || 3000}</span><span class="tunnel-tab-time" data-tunnel-time="${t.sessionId}">${formatTunnelShortTime(rem)}</span>`;
      pill.addEventListener('click', () => {
        if (!currentSession || currentSession.sessionId !== t.sessionId) {
          currentSession = t;
          totalSessionSecs = (t.durationMinutes || 5) * 60;
          remainingSecs = t.expiresAt ? Math.max(0, Math.round((t.expiresAt - Date.now()) / 1000)) : (t.remainingSeconds || totalSessionSecs);
          renderActiveSession(t);
        }
      });
      multiTunnelsBar.appendChild(pill);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'tunnel-tab-add';
    addBtn.textContent = '+ New Tunnel';
    addBtn.addEventListener('click', () => {
      const consoleCard = document.querySelector('.console-card');
      if (consoleCard) consoleCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (portInput) {
        setTimeout(() => {
          portInput.focus();
          portInput.select();
        }, 250);
      }
    });
    multiTunnelsBar.appendChild(addBtn);
  }

  // Check if sessions are already running on the server (or saved in localStorage)
  async function checkExistingSession() {
    let savedList = [];
    try {
      const rawMulti = localStorage.getItem('tunnelsnap_active_sessions');
      if (rawMulti) {
        const parsed = JSON.parse(rawMulti);
        if (Array.isArray(parsed)) savedList = parsed;
      }
      if (savedList.length === 0) {
        const rawSingle = localStorage.getItem('tunnelsnap_active_session');
        if (rawSingle) {
          const parsedSingle = JSON.parse(rawSingle);
          if (parsedSingle && parsedSingle.sessionId) savedList = [parsedSingle];
        }
      }
    } catch (e) {}

    const restored = [];

    if (savedList.length > 0) {
      for (const saved of savedList) {
        if (!saved || !saved.sessionId) continue;
        let restoredItem = null;
        try {
          const res = await fetch(apiUrl(`/api/tunnel/status?sessionId=${encodeURIComponent(saved.sessionId)}`));
          const data = await res.json();
          if (data.active && data.url) {
            restoredItem = data;
          }
        } catch (e) {
          console.error(e);
        }

        if (!restoredItem && saved.expiresAt && saved.expiresAt > Date.now()) {
          const rem = Math.round((saved.expiresAt - Date.now()) / 1000);
          if (rem > 5) {
            saved.remainingSeconds = rem;
            restoredItem = saved;
          }
        }

        if (restoredItem) {
          if (!restoredItem.expiresAt) {
            restoredItem.expiresAt = Date.now() + (restoredItem.remainingSeconds || (restoredItem.durationMinutes || 5) * 60) * 1000;
          }
          restored.push(restoredItem);
        }
      }
    } else {
      try {
        const res = await fetch(apiUrl('/api/tunnel/status'));
        const data = await res.json();
        if (data.active && data.url) {
          if (!data.expiresAt) {
            data.expiresAt = Date.now() + (data.remainingSeconds || (data.durationMinutes || 5) * 60) * 1000;
          }
          restored.push(data);
        }
      } catch (e) {
        console.error(e);
      }
    }

    if (restored.length > 0) {
      restored.forEach((item) => {
        activeTunnels.set(item.sessionId, item);
        connectBrowserRelay(item.sessionId, item.targetPort || 3000);
      });
      const primary = restored[restored.length - 1];
      currentSession = primary;
      selectedPort = primary.targetPort || 3000;
      if (portInput) portInput.value = selectedPort;
      totalSessionSecs = (primary.durationMinutes || 5) * 60;
      remainingSecs = primary.expiresAt ? Math.max(0, Math.round((primary.expiresAt - Date.now()) / 1000)) : (primary.remainingSeconds || totalSessionSecs);
      renderActiveSession(primary);
      return;
    }

    saveActiveTunnelsToStorage();
  }

  async function getLocalNetworkPermissionState() {
    try {
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        const status = await navigator.permissions.query({ name: 'local-network-access' });
        return status ? status.state : 'unknown';
      }
    } catch (e) {}
    return 'unknown';
  }

  async function scanAndShowLocalServers(skipPrePrompt = false) {
    const panel = document.getElementById('discoveredPortsPanel');
    const grid = document.getElementById('discoveredPortsGrid');
    const summary = document.getElementById('discoveredSummary');
    if (!panel || !grid || !summary) return;

    const isDesktopOrExt = Boolean(
      (window.tunnelSnapDesktop && typeof window.tunnelSnapDesktop.scanPorts === 'function') ||
      document.documentElement.dataset.tunnelsnapExtension
    );

    let lnaState = 'granted';
    const lnaGrantedFlag = localStorage.getItem('tunnelsnap_lna_granted') === '1';
    if (!isDesktopOrExt) {
      lnaState = await getLocalNetworkPermissionState();
      if (lnaState === 'denied') {
        try { localStorage.removeItem('tunnelsnap_lna_granted'); } catch (e) {}
        panel.style.display = 'block';
        summary.textContent = 'Local Network Access is blocked in Chrome';
        grid.innerHTML = '<div style="font-size:0.82rem; color:#9f1239; grid-column:1/-1;">Click the <strong>site settings icon</strong> (left of the URL bar) &rarr; set <strong>Local network access</strong> to <strong>Allow</strong>, then click <strong>Check Server</strong> again.</div>';
        return;
      }

      const alreadyPrompted = localStorage.getItem('tunnelsnap_lna_prompted') === '1';
      if (!skipPrePrompt && lnaState !== 'granted' && !lnaGrantedFlag && !alreadyPrompted) {
        showConfirmDialog({
          title: 'Allow Localhost Scanning?',
          message: 'To detect your running local servers (ports 3000, 4000, 5173, 8080, etc.), your browser will ask permission to access apps on this device. Please click "Allow" when prompted.',
          confirmText: 'Continue & Scan',
          cancelText: 'Cancel',
          onConfirm: () => {
            try { localStorage.setItem('tunnelsnap_lna_prompted', '1'); } catch (e) {}
            scanAndShowLocalServers(true);
          }
        });
        return;
      }
    }

    panel.style.display = 'block';
    summary.textContent = 'Scanning active localhost servers...';
    grid.innerHTML = '';
    if (btnRefreshHealth) {
      btnRefreshHealth.disabled = true;
      btnRefreshHealth.textContent = 'Scanning...';
    }

    let servers = [];
    try {
      if (window.tunnelSnapDesktop && typeof window.tunnelSnapDesktop.scanPorts === 'function') {
        const res = await window.tunnelSnapDesktop.scanPorts();
        if (res && res.ok) servers = res.servers || [];
      } else {
        const probePort = async (p, timeoutMs) => {
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), timeoutMs);
            await fetch(`http://127.0.0.1:${p}`, { mode: 'no-cors', signal: ctrl.signal });
            clearTimeout(t);
            servers.push({ port: p, process: 'Local Server', title: `Running on :${p}` });
          } catch (e) {}
        };

        // Probe :3000 first with a generous timeout if browser permission prompt may appear
        const firstTimeout = lnaState === 'granted' ? 1500 : 15000;
        await probePort(3000, firstTimeout);

        const rest = [3001, 3002, 4000, 4050, 4200, 5000, 5173, 8000, 8080];
        await Promise.all(rest.map((p) => probePort(p, 1500)));
        servers.sort((a, b) => a.port - b.port);
      }
    } catch (err) {}

    if (btnRefreshHealth) {
      btnRefreshHealth.disabled = false;
      btnRefreshHealth.textContent = 'Check Server';
    }

    if (servers.length > 0) {
      try { localStorage.setItem('tunnelsnap_lna_granted', '1'); } catch (e) {}
    }

    if (servers.length === 0) {
      summary.textContent = 'No active localhost servers detected';
      grid.innerHTML = '<div style="font-size:0.82rem; color:#64748b; grid-column:1/-1;">Start a local dev server (e.g. port 3000) and click <strong>Allow</strong> if Chrome asks for Local Network Access, or use the <strong>TunnelSnap Desktop App</strong> for automatic port scanning.</div>';
      return;
    }

    summary.textContent = `Found ${servers.length} running local server${servers.length === 1 ? '' : 's'}`;
    grid.innerHTML = '';
    servers.forEach((srv) => {
      const card = document.createElement('div');
      card.className = 'discovered-server-card';
      card.innerHTML = `
        <div class="ds-top">
          <span class="ds-port-pill">:${srv.port}</span>
          <span class="ds-proc-tag">${srv.process || 'Running'}</span>
        </div>
        <div class="ds-title" title="${srv.title || ''}">${srv.title || `localhost:${srv.port}`}</div>
        <div class="ds-actions">
          <button type="button" class="ds-btn js-select-port">Select</button>
          <button type="button" class="ds-btn launch js-launch-port">Launch &rarr;</button>
        </div>
      `;
      card.querySelector('.js-select-port')?.addEventListener('click', () => {
        selectedPort = srv.port;
        if (portInput) portInput.value = srv.port;
        portChips.forEach(c => c.classList.toggle('active', parseInt(c.dataset.port, 10) === srv.port));
        checkTargetHealth();
        showToast(`Selected localhost:${srv.port}`);
      });
      card.querySelector('.js-launch-port')?.addEventListener('click', () => {
        selectedPort = srv.port;
        if (portInput) portInput.value = srv.port;
        portChips.forEach(c => c.classList.toggle('active', parseInt(c.dataset.port, 10) === srv.port));
        handleLaunchClick();
      });
      grid.appendChild(card);
    });
  }

  // Ping Localhost Port (Probed directly from the developer's browser)
  async function checkTargetHealth() {
    selectedPort = parseInt(portInput.value, 10) || 3000;
    portStatusBadge.className = 'port-status-badge';
    statusIcon.textContent = '';
    statusText.textContent = `Testing localhost:${selectedPort}...`;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1200);
      await fetch(`http://127.0.0.1:${selectedPort}`, { mode: 'no-cors', signal: controller.signal });
      clearTimeout(timeoutId);

      portStatusBadge.className = 'port-status-badge live';
      statusIcon.textContent = '';
      statusText.textContent = `Live on localhost:${selectedPort} (Ready to stream)`;
    } catch (e) {
      // If browser mixed-content policy blocks http or server is starting up,
      // show configured status instead of false-negative offline warning
      portStatusBadge.className = 'port-status-badge live';
      statusIcon.textContent = '';
      statusText.textContent = `Port ${selectedPort} Ready (Will stream when active)`;
    }
  }

  // Launch Button Click Handler (100% Free for all durations)
  function handleLaunchClick() {
    if (!currentUser || !currentUser.loggedIn) {
      openAuthModal('signup');
      return;
    }

    selectedPort = parseInt(portInput.value, 10) || 3000;
    startSession(selectedPort, selectedMinutes, `${selectedMinutes}-Min Free Tunnel`);
  }

  // Directly Open Official Razorpay Checkout (No intermediate QR modal)
  async function triggerDirectRazorpayCheckout(minutes, price, actionType = 'start') {
    activePaymentOrder = {
      minutes: minutes,
      price: price,
      actionType: actionType
    };

    if (actionType === 'start' && btnLaunchTunnel) {
      btnLaunchTunnel.disabled = true;
      btnLaunchText.textContent = 'Opening Razorpay...';
    }

    try {
      const orderRes = await fetch(apiUrl('/api/payment/create-order'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: price,
          planMinutes: minutes,
          planName: `${minutes}-Min ${actionType === 'extend' ? 'Extension' : 'Pass'}`
        })
      });

      const orderData = await orderRes.json();
      if (!orderData.success) {
        throw new Error(orderData.error || 'Failed to initiate checkout order');
      }

      // If Razorpay live gateway keys are present and SDK is available, open native Razorpay popup directly
      if (orderData.isConfigured && window.Razorpay) {
        const options = {
          key: orderData.keyId,
          amount: orderData.amount,
          currency: orderData.currency || 'INR',
          name: 'TunnelSnap',
          description: `${minutes}-Minute ${actionType === 'extend' ? 'Tunnel Extension' : 'Tunnel Pass'}`,
          order_id: orderData.orderId,
          prefill: {
            name: currentUser?.name || 'Developer',
            email: currentUser?.email || 'developer@pixorva.com',
            contact: currentUser?.phone || ''
          },
          theme: {
            color: '#e11d48'
          },
          handler: async function (response) {
            showToast('Payment successful! Establishing tunnel...');
            await verifyAndActivatePayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              planMinutes: minutes,
              planName: `${minutes}-Min Pass`,
              targetPort: selectedPort,
              actionType: actionType
            });
          },
          modal: {
            ondismiss: function () {
              if (btnLaunchTunnel) {
                btnLaunchTunnel.disabled = false;
                updateLaunchButtonText();
              }
            }
          }
        };

        const rzp = new window.Razorpay(options);
        rzp.on('payment.failed', function (response) {
          showAlertDialog({
            title: 'Payment Failed',
            message: response.error?.description || 'Transaction was declined or cancelled.'
          });
          if (btnLaunchTunnel) {
            btnLaunchTunnel.disabled = false;
            updateLaunchButtonText();
          }
        });
        rzp.open();
      } else {
        // Fallback for Sandbox / Test Mode if live credentials not set
        openPaymentModal(minutes, price, actionType);
      }
    } catch (err) {
      console.error('[Razorpay Checkout Error]', err);
      showAlertDialog({
        title: 'Checkout Error',
        message: err.message || 'Unable to open Razorpay gateway.'
      });
      if (btnLaunchTunnel) {
        btnLaunchTunnel.disabled = false;
        updateLaunchButtonText();
      }
    }
  }

  // Load Payment Gateway Configuration from Server
  async function loadPaymentConfig() {
    try {
      const res = await fetch(apiUrl('/api/payment/config'));
      const data = await res.json();
      currentPaymentConfig = data;

      if (gatewayStatusPill && gatewayStatusText) {
        if (data.isConfigured) {
          gatewayStatusPill.classList.add('live');
          gatewayStatusText.textContent = 'Razorpay Live Gateway Active';
        } else {
          gatewayStatusPill.classList.remove('live');
          gatewayStatusText.textContent = 'Razorpay Sandbox Mode (Ready for Testing)';
        }
      }
    } catch (e) {
      console.warn('Could not load payment config', e);
    }
  }

  // Open Payment Modal
  function openPaymentModal(minutes, price, actionType = 'start') {
    activePaymentOrder = {
      minutes: minutes,
      price: price,
      actionType: actionType
    };

    if (payPlanName) {
      payPlanName.textContent = actionType === 'extend'
        ? `+${minutes}-Minute Session Extension`
        : `${minutes}-Minute Access Pass`;
    }
    if (payAmountVal) payAmountVal.textContent = `₹${price}`;
    if (payBtnAmountText) payBtnAmountText.textContent = `₹${price}`;

    if (btnRazorpayPay) {
      btnRazorpayPay.disabled = false;
      btnRazorpayPay.innerHTML = `Pay <span id="payBtnAmountText">₹${price}</span> via Razorpay &rarr;`;
    }

    const upiString = `upi://pay?pa=tunnelsnap@upi&pn=TunnelSnap&am=${price}&cu=INR&tn=TunnelPass-${minutes}min`;
    if (upiQrTarget) {
      upiQrTarget.innerHTML = '<div class="qr-spinner">Loading UPI QR...</div>';
      fetch(apiUrl(`/api/qr?text=${encodeURIComponent(upiString)}&type=svg&dark=%230f172a`))
        .then(res => res.text())
        .then(svg => {
          if (upiQrTarget) upiQrTarget.innerHTML = svg;
        })
        .catch(() => {});
    }

    paymentModal.classList.add('active');
  }

  // Handle Razorpay Checkout
  async function handleRazorpayCheckout() {
    if (!activePaymentOrder) return;
    const { minutes, price, actionType } = activePaymentOrder;

    btnRazorpayPay.disabled = true;
    btnRazorpayPay.textContent = 'Connecting to Razorpay...';

    try {
      const orderRes = await fetch(apiUrl('/api/payment/create-order'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: price,
          planMinutes: minutes,
          planName: `${minutes}-Min ${actionType === 'extend' ? 'Extension' : 'Pass'}`
        })
      });

      const orderData = await orderRes.json();
      if (!orderData.success) {
        throw new Error(orderData.error || 'Failed to initiate checkout order');
      }

      // If Razorpay live gateway keys are present and SDK is available
      if (orderData.isConfigured && window.Razorpay) {
        const options = {
          key: orderData.keyId,
          amount: orderData.amount,
          currency: orderData.currency || 'INR',
          name: 'TunnelSnap',
          description: `${minutes}-Minute ${actionType === 'extend' ? 'Tunnel Extension' : 'Tunnel Pass'}`,
          order_id: orderData.orderId,
          prefill: {
            name: currentUser?.name || 'Developer',
            email: currentUser?.email || 'developer@tunnelsnap.dev',
            contact: currentUser?.phone || '9876543210'
          },
          theme: {
            color: '#e11d48'
          },
          handler: async function (response) {
            btnRazorpayPay.textContent = 'Verifying Payment...';
            await verifyAndActivatePayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              planMinutes: minutes,
              planName: `${minutes}-Min Pass`,
              targetPort: selectedPort,
              actionType: actionType
            });
          },
          modal: {
            ondismiss: function () {
              btnRazorpayPay.disabled = false;
              btnRazorpayPay.innerHTML = `Pay <span id="payBtnAmountText">₹${price}</span> via Razorpay &rarr;`;
            }
          }
        };

        const rzp = new window.Razorpay(options);
        rzp.on('payment.failed', function (response) {
          showAlertDialog({
            title: 'Payment Failed',
            message: response.error?.description || 'Transaction was declined or cancelled.'
          });
          btnRazorpayPay.disabled = false;
          btnRazorpayPay.innerHTML = `Pay <span id="payBtnAmountText">₹${price}</span> via Razorpay &rarr;`;
        });
        rzp.open();
      } else {
        // Fallback for Sandbox / Test without live credentials
        btnRazorpayPay.textContent = 'Verifying Sandbox Payment...';
        await verifyAndActivatePayment({
          razorpay_order_id: orderData.orderId,
          razorpay_payment_id: `pay_sandbox_${Date.now()}`,
          razorpay_signature: 'sandbox_valid',
          planMinutes: minutes,
          planName: `${minutes}-Min Pass`,
          targetPort: selectedPort,
          actionType: actionType
        });
      }
    } catch (err) {
      console.error('[Razorpay Checkout Error]', err);
      showAlertDialog({
        title: 'Checkout Error',
        message: err.message || 'Unable to open Razorpay gateway.'
      });
      btnRazorpayPay.disabled = false;
      btnRazorpayPay.innerHTML = `Pay <span id="payBtnAmountText">₹${price}</span> via Razorpay &rarr;`;
    }
  }

  // Verify and Activate Tunnel Session
  async function verifyAndActivatePayment(payload) {
    try {
      const res = await fetch(apiUrl('/api/payment/verify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Payment verification failed');
      }

      paymentModal.classList.remove('active');

      if (payload.actionType === 'extend') {
        totalSessionSecs += payload.planMinutes * 60;
        remainingSecs = data.remainingSeconds;
        showToast(`Payment Verified! Added +${payload.planMinutes} minutes.`);
      } else {
        currentSession = {
          url: data.url,
          provider: data.provider,
          targetPort: data.targetPort,
          durationMinutes: data.durationMinutes,
          expiresAt: data.expiresAt,
          remainingSeconds: data.remainingSeconds
        };
        totalSessionSecs = data.durationMinutes * 60;
        remainingSecs = data.remainingSeconds;
        renderActiveSession(currentSession);
        showToast(`Payment of ₹${activePaymentOrder ? activePaymentOrder.price : ''} Verified! Tunnel Live.`);
      }
    } catch (err) {
      console.error('[Verification Error]', err);
      showAlertDialog({
        title: 'Verification Failed',
        message: err.message || 'Could not verify payment with Razorpay.'
      });
    } finally {
      if (btnRazorpayPay) {
        btnRazorpayPay.disabled = false;
        btnRazorpayPay.innerHTML = `Pay <span id="payBtnAmountText">₹${activePaymentOrder ? activePaymentOrder.price : 10}</span> via Razorpay &rarr;`;
      }
    }
  }

  // Handle Sandbox Instant Test Payment Simulation
  async function handleSandboxPaymentSimulation() {
    if (!activePaymentOrder) return;
    const { minutes, actionType } = activePaymentOrder;
    btnSimulatePayment.disabled = true;
    btnSimulatePayment.textContent = 'Processing Sandbox...';

    await verifyAndActivatePayment({
      razorpay_order_id: `order_mock_${Date.now()}`,
      razorpay_payment_id: `pay_mock_${Date.now()}`,
      razorpay_signature: 'sandbox_valid',
      planMinutes: minutes,
      planName: `${minutes}-Min Pass`,
      targetPort: selectedPort,
      actionType: actionType
    });

    btnSimulatePayment.disabled = false;
    btnSimulatePayment.textContent = 'Simulate Test Payment (Sandbox Instant)';
  }

  // Start Tunnel Session
  async function startSession(port, durationMinutes, planName) {
    btnLaunchTunnel.disabled = true;
    btnLaunchText.textContent = 'Establishing Secure Tunnel...';

    try {
      const res = await fetch(apiUrl('/api/tunnel/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPort: port,
          durationMinutes: durationMinutes,
          planName: planName
        })
      });

      const data = await res.json();
      if (data.success && data.url) {
        currentSession = data;
        totalSessionSecs = data.durationMinutes * 60;
        remainingSecs = data.remainingSeconds;
        renderActiveSession(data);
        showToast(`Tunnel Live! Session active for ${data.durationMinutes} minutes.`);
      } else {
        showAlertDialog({
          title: 'Launch Failed',
          message: data.error || 'Failed to start tunnel. Check if port is open.'
        });
      }
    } catch (err) {
      showAlertDialog({
        title: 'Connection Error',
        message: `Error starting tunnel: ${err.message}`
      });
    } finally {
      btnLaunchTunnel.disabled = false;
      updateLaunchButtonText();
    }
  }

  // WebSocket Relay Management (Zero-Terminal In-Browser Bridge)
  function updateRelayStatus(status, text) {
    if (relayStatusText) relayStatusText.textContent = text;
    if (relayPingDot) {
      if (status === 'live') {
        relayPingDot.className = 'relay-ping-pulse';
      } else if (status === 'connecting') {
        relayPingDot.className = 'relay-ping-pulse';
      } else {
        relayPingDot.className = 'relay-ping-pulse offline';
      }
    }
  }

  function updateRelayTrafficDisplay(sessionId) {
    const sid = sessionId || (currentSession && currentSession.sessionId);
    const count = sid ? (relayRequestCounts.get(sid) || 0) : 0;
    if (relayTrafficCounter) {
      relayTrafficCounter.textContent = `${count} request${count === 1 ? '' : 's'}`;
    }
  }

  function connectBrowserRelay(sessionId, targetPort) {
    const existingWs = relaySockets.get(sessionId);
    if (existingWs && (existingWs.readyState === WebSocket.OPEN || existingWs.readyState === WebSocket.CONNECTING)) {
      const st = relayStatuses.get(sessionId);
      if (currentSession && currentSession.sessionId === sessionId) {
        updateRelayTrafficDisplay(sessionId);
        if (st) updateRelayStatus(st.status, st.text);
      }
      return;
    }

    if (!relayRequestCounts.has(sessionId)) {
      relayRequestCounts.set(sessionId, 0);
    }
    relayStatuses.set(sessionId, { status: 'connecting', text: 'Connecting browser relay...' });
    if (currentSession && currentSession.sessionId === sessionId) {
      updateRelayTrafficDisplay(sessionId);
      updateRelayStatus('connecting', 'Connecting browser relay...');
    }

    const wsUrl = `${wsBaseUrl()}/api/relay-ws?sessionId=${encodeURIComponent(sessionId)}&targetPort=${targetPort}`;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
      relaySockets.set(sessionId, ws);
    } catch (err) {
      console.error('[Relay] WebSocket init error:', err);
      relayStatuses.set(sessionId, { status: 'offline', text: 'Web relay unavailable. Use Terminal CLI.' });
      if (currentSession && currentSession.sessionId === sessionId) {
        updateRelayStatus('offline', 'Web relay unavailable. Use Terminal CLI.');
      }
      return;
    }

    ws.onopen = () => {
      console.log('[Relay] In-browser relay live for session:', sessionId);
      const viaDesktop = Boolean(window.tunnelSnapDesktop);
      const viaExt = Boolean(document.documentElement.dataset.tunnelsnapExtension);
      const liveText = viaDesktop
        ? `Relaying localhost:${targetPort} via Desktop App (CORS-Free)`
        : (viaExt
          ? `Relaying localhost:${targetPort} via Extension (CORS-Free)`
          : `Relaying localhost:${targetPort} live from this tab`);
      relayStatuses.set(sessionId, { status: 'live', text: liveText });
      if (currentSession && currentSession.sessionId === sessionId) {
        updateRelayStatus('live', liveText);
      }
      renderMultiTunnelsBar();
    };

    ws.onmessage = async (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'HTTP_REQUEST') {
          const nextCount = (relayRequestCounts.get(sessionId) || 0) + 1;
          relayRequestCounts.set(sessionId, nextCount);
          if (currentSession && currentSession.sessionId === sessionId) {
            updateRelayTrafficDisplay(sessionId);
          }
          handleRelayedHttpRequest(msg, targetPort, ws);
        }
      } catch (err) {
        console.error('[Relay] Message handling error:', err);
      }
    };

    ws.onerror = (err) => {
      console.warn('[Relay] WebSocket error:', err);
    };

    ws.onclose = () => {
      console.log('[Relay] WebSocket closed for session:', sessionId);
      if (relaySockets.get(sessionId) === ws) {
        relaySockets.delete(sessionId);
      }
      relayStatuses.set(sessionId, { status: 'offline', text: 'Relay disconnected (reconnecting...)' });
      if (currentSession && currentSession.sessionId === sessionId) {
        updateRelayStatus('offline', 'Relay disconnected (reconnecting...)');
      }
      renderMultiTunnelsBar();
      if (activeTunnels.has(sessionId)) {
        setTimeout(() => {
          if (activeTunnels.has(sessionId)) {
            connectBrowserRelay(sessionId, targetPort);
          }
        }, 3000);
      }
    };
  }

  function fetchViaExtension(payload) {
    return new Promise((resolve, reject) => {
      const reqId = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        reject(new Error('Extension relay timeout'));
      }, 14000);

      function onMsg(event) {
        if (event.source !== window || !event.data || event.data.type !== 'TUNNELSNAP_EXT_RESPONSE') return;
        if (event.data.requestId !== reqId) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        if (event.data.response && event.data.response.ok) {
          resolve(event.data.response);
        } else {
          reject(new Error((event.data.response && event.data.response.error) || 'Extension fetch failed'));
        }
      }

      window.addEventListener('message', onMsg);
      window.postMessage({ type: 'TUNNELSNAP_EXT_FETCH', requestId: reqId, payload }, '*');
    });
  }

  async function handleRelayedHttpRequest(msg, targetPort, ws) {
    const localUrl = `http://127.0.0.1:${targetPort}${msg.url || '/'}`;
    const fetchOpts = {
      method: msg.method || 'GET',
      headers: {}
    };

    const isCorsFreeRelay = Boolean(
      (window.tunnelSnapDesktop && typeof window.tunnelSnapDesktop.fetchLocal === 'function') ||
      document.documentElement.dataset.tunnelsnapExtension
    );

    if (msg.headers) {
      Object.entries(msg.headers).forEach(([k, v]) => {
        const lower = k.toLowerCase();
        const blockedAlways = ['host', 'connection', 'content-length', 'cookie', 'origin', 'referer', 'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-user', 'upgrade-insecure-requests', 'x-real-ip', 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-forwarded-port'];
        const blockedInBrowser = ['accept-encoding', 'cache-control', 'pragma', 'user-agent', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'priority'];
        if (!blockedAlways.includes(lower) && (isCorsFreeRelay || !blockedInBrowser.includes(lower))) {
          fetchOpts.headers[k] = v;
        }
      });
    }

    if (msg.body && !['GET', 'HEAD'].includes(msg.method)) {
      fetchOpts.body = typeof msg.body === 'object' ? JSON.stringify(msg.body) : msg.body;
    }

    try {
      let status, respHeaders, bodyContent, isBase64;

      if (window.tunnelSnapDesktop && typeof window.tunnelSnapDesktop.fetchLocal === 'function') {
        const deskResp = await window.tunnelSnapDesktop.fetchLocal({
          url: localUrl,
          method: fetchOpts.method,
          headers: fetchOpts.headers,
          body: fetchOpts.body
        });
        if (!deskResp || !deskResp.ok) {
          throw new Error((deskResp && deskResp.error) || 'Desktop relay fetch failed');
        }
        status = deskResp.status;
        respHeaders = deskResp.headers || {};
        bodyContent = deskResp.body;
        isBase64 = Boolean(deskResp.isBase64);
      } else if (document.documentElement.dataset.tunnelsnapExtension) {
        const extResp = await fetchViaExtension({
          url: localUrl,
          method: fetchOpts.method,
          headers: fetchOpts.headers,
          body: fetchOpts.body
        });
        status = extResp.status;
        respHeaders = extResp.headers || {};
        bodyContent = extResp.body;
        isBase64 = Boolean(extResp.isBase64);
      } else {
        const resp = await fetch(localUrl, fetchOpts);
        respHeaders = {};
        resp.headers.forEach((val, key) => {
          respHeaders[key] = val;
        });

        const contentType = resp.headers.get('content-type') || '';
        const isText = contentType.includes('text') || contentType.includes('json') || contentType.includes('javascript') || contentType.includes('xml') || contentType.includes('svg');

        isBase64 = false;
        if (isText) {
          bodyContent = await resp.text();
        } else {
          const buffer = await resp.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          bodyContent = btoa(binary);
          isBase64 = true;
        }
        status = resp.status;
      }

      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'HTTP_RESPONSE',
          requestId: msg.requestId,
          status: status,
          headers: respHeaders,
          body: bodyContent,
          isBase64: isBase64
        }));
      }
    } catch (fetchErr) {
      console.error('[Relay] Local dev server fetch failed:', localUrl, fetchErr);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'HTTP_RESPONSE',
          requestId: msg.requestId,
          status: 502,
          headers: { 'content-type': 'text/html' },
          body: `
            <div style="font-family: system-ui, sans-serif; padding: 30px; text-align: center; color: #333;">
              <h3 style="color: #e11d48; margin-top: 0;">502 Bad Gateway (Local Dev Server Offline)</h3>
              <p>TunnelSnap is streaming through your browser, but could not connect to <strong>localhost:${targetPort}</strong>.</p>
              <p style="color: #666; font-size: 0.9rem;">Make sure your development server on port <strong>${targetPort}</strong> is actively running.</p>
            </div>
          `,
          isBase64: false
        }));
      }
    }
  }

  // Render Active Session UI
  function renderActiveSession(data) {
    if (data && data.sessionId) {
      if (!data.expiresAt) {
        data.expiresAt = Date.now() + (data.remainingSeconds || (data.durationMinutes || 5) * 60) * 1000;
      }
      activeTunnels.set(data.sessionId, data);
      currentSession = data;
      saveActiveTunnelsToStorage();
    }
    expiredSessionCard.style.display = 'none';
    activeSessionCard.style.display = 'block';

    sessionPlanLabel.textContent = `${data.durationMinutes}-Minute Pass Active`;
    publicUrlStr.textContent = data.url;
    btnOpenExternal.href = data.url;
    if (curlSnippetCode) curlSnippetCode.textContent = `curl ${data.url}`;

    const activePort = data.targetPort || selectedPort || 3000;
    const terminalPortLabel = document.getElementById('terminalPortLabel');
    if (terminalPortLabel) terminalPortLabel.textContent = String(activePort);
    if (terminalSnippetCode) {
      terminalSnippetCode.textContent = data.terminalCommand || `curl -sSL ${apiUrl(`/cli/${data.sessionId}?port=${activePort}`)} | node`;
    }
    if (btnCopyNpxCmd && data.sessionId) {
      const cliUrl = data.terminalCommand
        ? (data.terminalCommand.match(/https?:\/\/\S+/) || [`${apiUrl(`/cli/${data.sessionId}?port=${activePort}`)}`])[0]
        : `${window.location.origin}/cli/${data.sessionId}?port=${activePort}`;
      btnCopyNpxCmd.dataset.winCmd = `(irm '${cliUrl}') | node`;
    }

    // Connect In-Browser Web Relay (reuses open WS if already connected for this sessionId)
    if (data.sessionId) {
      connectBrowserRelay(data.sessionId, activePort);
      updateRelayTrafficDisplay(data.sessionId);
    }

    // Render QR Code (Direct SVG)
    liveQrTarget.innerHTML = '<div class="qr-spinner">Rendering QR code...</div>';
    fetch(apiUrl(`/api/qr?text=${encodeURIComponent(data.url)}&type=svg`))
      .then(res => res.text())
      .then(svg => {
        liveQrTarget.innerHTML = svg;
      })
      .catch(() => {
        liveQrTarget.innerHTML = '<div>Error loading QR</div>';
      });

    renderMultiTunnelsBar();
    startCountdown();

    activeSessionCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Countdown timer (ticks all active tunnels simultaneously)
  function startCountdown() {
    if (countdownTimer) clearInterval(countdownTimer);

    function tick() {
      const now = Date.now();
      const expiredIds = [];

      activeTunnels.forEach((t, sid) => {
        const rem = t.expiresAt ? Math.max(0, Math.round((t.expiresAt - now) / 1000)) : 0;
        const pillTimeEl = multiTunnelsBar ? multiTunnelsBar.querySelector(`[data-tunnel-time="${sid}"]`) : null;
        if (pillTimeEl) {
          pillTimeEl.textContent = formatTunnelShortTime(rem);
        }
        if (rem <= 0) {
          expiredIds.push(sid);
        }
      });

      expiredIds.forEach((sid) => handleSessionExpired(sid));

      if (!currentSession) {
        if (activeTunnels.size === 0 && countdownTimer) {
          clearInterval(countdownTimer);
          countdownTimer = null;
        }
        return;
      }

      remainingSecs = currentSession.expiresAt
        ? Math.max(0, Math.round((currentSession.expiresAt - now) / 1000))
        : Math.max(0, remainingSecs);

      const mins = Math.floor(remainingSecs / 60);
      const secs = remainingSecs % 60;
      const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

      liveTimerDigits.textContent = formatted;
      fsTimerClock.textContent = formatted;

      const pct = Math.max(0, Math.min(100, (remainingSecs / totalSessionSecs) * 100));
      liveTimerFill.style.width = `${pct}%`;
    }

    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  // Session Expired
  function handleSessionExpired(sessionId) {
    const sid = sessionId || (currentSession && currentSession.sessionId);
    if (!sid) return;

    const ws = relaySockets.get(sid);
    if (ws) {
      try { ws.close(); } catch (e) {}
      relaySockets.delete(sid);
    }
    relayRequestCounts.delete(sid);
    relayStatuses.delete(sid);
    const expiredTunnel = activeTunnels.get(sid);
    activeTunnels.delete(sid);
    saveActiveTunnelsToStorage();

    if (activeTunnels.size > 0) {
      if (currentSession && currentSession.sessionId === sid) {
        const nextTunnel = activeTunnels.values().next().value;
        currentSession = nextTunnel;
        totalSessionSecs = (nextTunnel.durationMinutes || 5) * 60;
        remainingSecs = nextTunnel.expiresAt ? Math.max(0, Math.round((nextTunnel.expiresAt - Date.now()) / 1000)) : 0;
        renderActiveSession(nextTunnel);
      } else {
        renderMultiTunnelsBar();
      }
      showToast(`Tunnel :${expiredTunnel ? expiredTunnel.targetPort : ''} expired.`);
      return;
    }

    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    currentSession = null;
    renderMultiTunnelsBar();
    activeSessionCard.style.display = 'none';
    expiredSessionCard.style.display = 'block';
    showToast('Session expired. Tunnel closed.');
  }

  // Extend Session (+ min)
  async function extendSession(addMinutes) {
    if (!currentSession) return;
    try {
      const res = await fetch(apiUrl('/api/tunnel/extend'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ addMinutes, sessionId: currentSession.sessionId })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not extend tunnel');
      }
      totalSessionSecs += addMinutes * 60;
      remainingSecs = data.remainingSeconds;
      currentSession.expiresAt = Date.now() + data.remainingSeconds * 1000;
      activeTunnels.set(currentSession.sessionId, currentSession);
      saveActiveTunnelsToStorage();
      showToast(`Extended tunnel by +${addMinutes} minutes (Free)!`);
    } catch (err) {
      showToast(err.message || 'Could not extend session');
    }
  }

  // Revoke / Stop Session (Custom UI Dialog)
  async function revokeSession() {
    if (!currentSession) return;
    const targetSid = currentSession.sessionId;
    const targetPortLabel = currentSession.targetPort || 3000;

    showConfirmDialog({
      title: `Revoke :${targetPortLabel} Tunnel?`,
      message: `Are you sure you want to revoke access and close the localhost:${targetPortLabel} tunnel immediately? Connected devices on this URL will lose access.`,
      confirmText: 'Revoke Immediately',
      isDanger: true,
      onConfirm: async () => {
        activeTunnels.delete(targetSid);
        const ws = relaySockets.get(targetSid);
        if (ws) {
          try { ws.close(); } catch (e) {}
          relaySockets.delete(targetSid);
        }
        relayRequestCounts.delete(targetSid);
        relayStatuses.delete(targetSid);

        try {
          await fetch(apiUrl('/api/tunnel/stop'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: targetSid })
          });
        } catch (e) {}

        if (activeTunnels.size > 0) {
          const nextTunnel = activeTunnels.values().next().value;
          currentSession = nextTunnel;
          totalSessionSecs = (nextTunnel.durationMinutes || 5) * 60;
          remainingSecs = nextTunnel.expiresAt ? Math.max(0, Math.round((nextTunnel.expiresAt - Date.now()) / 1000)) : 0;
          saveActiveTunnelsToStorage();
          renderActiveSession(nextTunnel);
        } else {
          if (countdownTimer) {
            clearInterval(countdownTimer);
            countdownTimer = null;
          }
          currentSession = null;
          saveActiveTunnelsToStorage();
          renderMultiTunnelsBar();
          activeSessionCard.style.display = 'none';
          expiredSessionCard.style.display = 'block';
        }
        showToast(`Closed :${targetPortLabel} tunnel.`);
      }
    });
  }

  // Download QR PNG
  function downloadQrPng() {
    const svgEl = liveQrTarget.querySelector('svg');
    if (!svgEl) return;

    const svgData = new XMLSerializer().serializeToString(svgEl);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();

    canvas.width = 600;
    canvas.height = 600;

    img.onload = () => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 600, 600);
      ctx.drawImage(img, 40, 40, 520, 520);

      const a = document.createElement('a');
      a.download = `tunnelsnap-port-${selectedPort}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
      showToast('QR code saved as PNG');
    };

    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)));
  }

  // Show Toast
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => {
      toast.classList.remove('show');
    }, 2400);
  }

  // Setup Event Listeners
  function setupEventListeners() {
    // Auth Trigger Buttons
    btnOpenLogin?.addEventListener('click', () => openAuthModal('login'));
    btnOpenSignup?.addEventListener('click', () => openAuthModal('signup'));
    btnNavGetFree?.addEventListener('click', () => openAuthModal('signup'));
    btnLockedLogin?.addEventListener('click', () => openAuthModal('login'));
    btnLockedSignup?.addEventListener('click', () => openAuthModal('signup'));
    btnPricingFreeCta?.addEventListener('click', () => openAuthModal('signup'));
    btnLogout?.addEventListener('click', handleLogout);

    // Hero CTA Button
    btnHeroCta?.addEventListener('click', (e) => {
      if (!currentUser || !currentUser.loggedIn) {
        e.preventDefault();
        openAuthModal('signup');
      }
    });

    // Auth Modal Tabs
    tabModeLogin?.addEventListener('click', () => openAuthModal('login'));
    tabModeSignup?.addEventListener('click', () => openAuthModal('signup'));

    // Auth Form Submit
    const authForm = document.getElementById('authForm');
    authForm?.addEventListener('submit', handleAuthSubmit);
    btnSubmitAuth?.addEventListener('click', handleAuthSubmit);

    btnGoogleLogin?.addEventListener('click', async () => {
      hideAuthError();
      // In Desktop App, open user's real Chrome/default browser so saved Google accounts appear
      if (window.tunnelSnapDesktop && typeof window.tunnelSnapDesktop.openBrowserAuth === 'function') {
        btnGoogleLogin.disabled = true;
        btnGoogleText.textContent = 'Waiting for browser sign-in...';
        try {
          const result = await window.tunnelSnapDesktop.openBrowserAuth(authMode);
          if (result && result.ok && result.data) {
            const d = result.data;
            currentUser = d.user;
            localStorage.setItem('tunnelsnap_current_user', JSON.stringify(currentUser));
            if (d.token) localStorage.setItem('tunnelsnap_auth_token', d.token);
            authModal.classList.remove('active');
            renderAuthState();
            if (d.needsProfileSetup) {
              openProfileModal(true);
            } else {
              showToast(`Welcome back, ${currentUser.name}! Signed in with Google.`);
            }
          } else {
            showAuthError((result && result.error) || 'Browser sign-in was cancelled.');
          }
        } catch (e) {
          showAuthError('Could not complete Google Sign-In.');
        } finally {
          btnGoogleLogin.disabled = false;
          btnGoogleText.textContent = authMode === 'signup' ? 'Sign up with Google' : 'Continue with Google';
        }
        return;
      }

      if (!googleClientId) {
        await loadAuthConfig();
      }
      if (!googleClientId) {
        showAuthError('Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID to your Render environment variables.');
        return;
      }
      if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
        showAuthError('Google Sign-In script is still loading. Please try again in a moment.');
        return;
      }
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: googleClientId,
        scope: 'openid email profile',
        callback: (tokenResponse) => {
          if (tokenResponse && tokenResponse.access_token) {
            completeGoogleAuth({ accessToken: tokenResponse.access_token });
          } else if (tokenResponse && tokenResponse.error) {
            showAuthError('Google Sign-In was cancelled or failed.');
          }
        }
      });
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    });

    btnCloseAuthModal?.addEventListener('click', () => {
      authModal.classList.remove('active');
    });

    // Profile Settings Modal Listeners
    const userProfilePillBtn = document.getElementById('userProfilePill');
    userProfilePillBtn?.addEventListener('click', () => openProfileModal(false));
    profileForm?.addEventListener('submit', handleProfileSave);
    btnSaveProfile?.addEventListener('click', handleProfileSave);
    btnCloseProfileModal?.addEventListener('click', () => {
      if (!profileSetupRequired) profileModal?.classList.remove('active');
    });
    profileModal?.addEventListener('click', (e) => {
      if (e.target === profileModal && !profileSetupRequired) {
        profileModal.classList.remove('active');
      }
    });

    authModal?.addEventListener('click', (e) => {
      if (e.target === authModal) authModal.classList.remove('active');
    });

    linkSwitchMode?.addEventListener('click', (e) => {
      e.preventDefault();
      openAuthModal(authMode === 'login' ? 'signup' : 'login');
    });

    // Reset Password Flow
    const btnForgotPw = document.getElementById('btnForgotPw');
    const resetPasswordForm = document.getElementById('resetPasswordForm');
    const linkBackToLogin = document.getElementById('linkBackToLogin');
    const btnSubmitResetPw = document.getElementById('btnSubmitResetPw');

    btnForgotPw?.addEventListener('click', (e) => {
      e.preventDefault();
      hideAuthError();
      if (authForm) authForm.style.display = 'none';
      if (resetPasswordForm) resetPasswordForm.style.display = 'flex';
      if (authModalTitle) authModalTitle.textContent = 'Reset Password';
      if (authModalSubtitle) authModalSubtitle.textContent = 'Verify your registered mobile number to set a new password.';
      const resetEmail = document.getElementById('resetEmail');
      if (resetEmail && authEmail && authEmail.value) resetEmail.value = authEmail.value;
    });

    linkBackToLogin?.addEventListener('click', (e) => {
      e.preventDefault();
      openAuthModal('login');
    });

    resetPasswordForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAuthError();
      const email = document.getElementById('resetEmail')?.value.trim() || '';
      const phone = document.getElementById('resetPhone')?.value.trim() || '';
      const newPassword = document.getElementById('resetNewPassword')?.value || '';

      try {
        if (btnSubmitResetPw) btnSubmitResetPw.disabled = true;
        const res = await fetch(apiUrl('/api/auth/reset-password'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, phone, newPassword })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          showAuthError(data.error || 'Could not reset password.');
          return;
        }
        openAuthModal('login');
        if (authEmail) authEmail.value = email;
        showToast(data.message || 'Password updated! Please log in.');
      } catch (err) {
        showAuthError('Unable to reach server to reset password.');
      } finally {
        if (btnSubmitResetPw) btnSubmitResetPw.disabled = false;
      }
    });

    // Port input change
    portInput?.addEventListener('input', () => {
      selectedPort = parseInt(portInput.value, 10) || 3000;
      portChips.forEach(chip => {
        if (parseInt(chip.dataset.port, 10) === selectedPort) {
          chip.classList.add('active');
        } else {
          chip.classList.remove('active');
        }
      });
    });

    portInput?.addEventListener('change', checkTargetHealth);
    btnPingLocal?.addEventListener('click', checkTargetHealth);
    btnRefreshHealth?.addEventListener('click', () => scanAndShowLocalServers(false));
    document.getElementById('btnCloseDiscovered')?.addEventListener('click', () => {
      const panel = document.getElementById('discoveredPortsPanel');
      if (panel) panel.style.display = 'none';
    });

    // Port Presets
    portChips.forEach(chip => {
      chip.addEventListener('click', () => {
        portChips.forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        selectedPort = parseInt(chip.dataset.port, 10);
        portInput.value = selectedPort;
        checkTargetHealth();
      });
    });

    // Duration & Pricing Options Click
    priceOptions.forEach(opt => {
      opt.addEventListener('click', () => {
        priceOptions.forEach(o => o.classList.remove('active'));
        opt.classList.add('active');
        selectedMinutes = parseInt(opt.dataset.minutes, 10);
        selectedPrice = parseInt(opt.dataset.price, 10);
        updateLaunchButtonText();
      });
    });

    // Launch Button
    btnLaunchTunnel?.addEventListener('click', handleLaunchClick);

    // Extend Buttons
    btnAdd5Min?.addEventListener('click', () => extendSession(5, 5));
    btnAdd15Min?.addEventListener('click', () => extendSession(15, 10));

    // Revoke Button
    btnRevokeAccess?.addEventListener('click', revokeSession);

    // Restart from Expired Card
    btnRestartSession?.addEventListener('click', () => {
      expiredSessionCard.style.display = 'none';
      handleLaunchClick();
    });

    // Copy public link
    btnCopyPublicUrl?.addEventListener('click', async () => {
      if (!currentSession || !currentSession.url) return;
      try {
        await navigator.clipboard.writeText(currentSession.url);
        copyBtnLabel.textContent = 'Copied!';
        showToast('Link copied to clipboard!');
        setTimeout(() => {
          copyBtnLabel.textContent = 'Copy Link';
        }, 2000);
      } catch (e) {
        showToast('Failed to copy');
      }
    });

    // Dual-Mode Connection Tab Switching
    tabModeBrowserRelay?.addEventListener('click', () => {
      tabModeBrowserRelay.classList.add('active');
      tabModeTerminal?.classList.remove('active');
      if (panelBrowserRelay) panelBrowserRelay.style.display = 'block';
      if (panelTerminalCommand) panelTerminalCommand.style.display = 'none';
    });

    tabModeTerminal?.addEventListener('click', () => {
      tabModeTerminal.classList.add('active');
      tabModeBrowserRelay?.classList.remove('active');
      if (panelTerminalCommand) panelTerminalCommand.style.display = 'block';
      if (panelBrowserRelay) panelBrowserRelay.style.display = 'none';
    });

    // Copy Terminal Command
    btnCopyTerminalCmd?.addEventListener('click', async () => {
      if (!terminalSnippetCode) return;
      try {
        await navigator.clipboard.writeText(terminalSnippetCode.textContent);
        btnCopyTerminalCmd.textContent = 'Copied!';
        showToast('Terminal command copied!');
        setTimeout(() => {
          btnCopyTerminalCmd.textContent = 'Copy Command';
        }, 2000);
      } catch (e) {
        showToast('Failed to copy');
      }
    });

    // Copy NPX Command
    btnCopyNpxCmd?.addEventListener('click', async () => {
      const port = (currentSession && currentSession.targetPort) || selectedPort || 3000;
      const winCmd = btnCopyNpxCmd.dataset.winCmd || `npx -y localtunnel --port ${port}`;
      try {
        await navigator.clipboard.writeText(winCmd);
        showToast('PowerShell command copied to clipboard!');
      } catch (e) {
        showToast('Failed to copy');
      }
    });

    // Copy curl command (backward compatibility)
    btnCopyCurl?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(curlSnippetCode ? curlSnippetCode.textContent : '');
        showToast('Curl snippet copied!');
      } catch (e) {}
    });

    // Native Web Share
    btnNativeShare?.addEventListener('click', async () => {
      if (!currentSession || !currentSession.url) return;
      if (navigator.share) {
        try {
          await navigator.share({
            title: `TunnelSnap Test: Port ${selectedPort}`,
            text: `Test my local app (Active for ${Math.round(remainingSecs / 60)} min): ${currentSession.url}`,
            url: currentSession.url
          });
        } catch (e) {}
      } else {
        await navigator.clipboard.writeText(currentSession.url);
        showToast('Link copied to clipboard');
      }
    });

    // QR Download
    btnSaveQrPng?.addEventListener('click', downloadQrPng);

    // Fullscreen QR Modal
    btnFullscreenModal?.addEventListener('click', () => {
      const svg = liveQrTarget.querySelector('svg');
      if (svg) {
        fsQrContainer.innerHTML = svg.outerHTML;
        fsUrlText.textContent = currentSession ? currentSession.url : '';
        fullscreenQrModal.classList.add('active');
      }
    });

    btnCloseFullscreenQr?.addEventListener('click', () => {
      fullscreenQrModal.classList.remove('active');
    });

    // Payment Modal Listeners (Razorpay & Simulation)
    btnClosePaymentModal?.addEventListener('click', () => {
      paymentModal.classList.remove('active');
    });

    btnRazorpayPay?.addEventListener('click', handleRazorpayCheckout);
    btnSimulatePayment?.addEventListener('click', handleSandboxPaymentSimulation);

    paymentModal?.addEventListener('click', (e) => {
      if (e.target === paymentModal) paymentModal.classList.remove('active');
    });

    // Dev Team Contact
    const btnContactTeam = document.getElementById('btnContactTeam');
    if (btnContactTeam) {
      btnContactTeam.addEventListener('click', () => {
        showToast('Dev Team Pass selected. Contact team@tunnelsnap.dev');
      });
    }

    // Architecture Simulation Ping Stream
    const btnPingSim = document.getElementById('btnPingSim');
    const pingStatusPill = document.getElementById('pingStatusPill');
    const pingStatusText = document.getElementById('pingStatusText');
    if (btnPingSim) {
      btnPingSim.addEventListener('click', () => {
        const packets = document.querySelectorAll('.laser-packet');
        const randomMs = Math.floor(Math.random() * 12) + 14; // 14-25ms
        
        btnPingSim.disabled = true;
        btnPingSim.innerHTML = '<svg class="ping-icon" width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg><span>Streaming Packets...</span>';
        if (pingStatusText) pingStatusText.textContent = `Streaming... (${randomMs}ms)`;
        if (pingStatusPill) pingStatusPill.style.borderColor = '#10b981';

        // Accelerate packet animations
        packets.forEach(p => {
          p.style.animationDuration = '0.7s';
        });

        setTimeout(() => {
          if (pingStatusText) pingStatusText.textContent = `Verified: ${randomMs}ms • 200 OK`;
          showToast(`Stream Verified! Localhost:3000 -> Global Relay -> Devices (${randomMs}ms)`);
          
          setTimeout(() => {
            btnPingSim.disabled = false;
            btnPingSim.innerHTML = '<svg class="ping-icon" width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg><span>Simulate Data Stream</span>';
            if (pingStatusText) pingStatusText.textContent = 'Relay: 18ms • Ready';
            if (pingStatusPill) pingStatusPill.style.borderColor = '';
            packets.forEach(p => {
              p.style.animationDuration = '';
            });
          }, 2200);
        }, 1100);
      });
    }

    // UI Confirmation & Alert Dialog Handlers (Zero Browser Popups)
    btnConfirmAction?.addEventListener('click', () => {
      const cb = confirmCallback;
      closeConfirmModal();
      if (cb && typeof cb === 'function') {
        cb();
      }
    });

    btnConfirmCancel?.addEventListener('click', () => {
      closeConfirmModal();
    });

    confirmModal?.addEventListener('click', (e) => {
      if (e.target === confirmModal) {
        closeConfirmModal();
      }
    });

    // Legal Modal Listeners
    btnCloseLegalModal?.addEventListener('click', closeLegalModal);
    btnCloseLegalBottom?.addEventListener('click', closeLegalModal);
    legalModal?.addEventListener('click', (e) => {
      if (e.target === legalModal) closeLegalModal();
    });

    tabLegalTerms?.addEventListener('click', () => switchLegalTab('terms'));
    tabLegalPrivacy?.addEventListener('click', () => switchLegalTab('privacy'));
    tabLegalRefund?.addEventListener('click', () => switchLegalTab('refund'));
    tabLegalContact?.addEventListener('click', () => switchLegalTab('contact'));

    document.querySelectorAll('.legal-trigger').forEach(trigger => {
      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        const tab = trigger.dataset.target || 'terms';
        openLegalModal(tab);
      });
    });

    window.addEventListener('hashchange', checkLegalHash);
  }

  // Legal Modal Functions (Pixorva Policies)
  function openLegalModal(tab = 'terms') {
    if (!legalModal) return;
    switchLegalTab(tab);
    legalModal.classList.add('active');
  }

  function closeLegalModal() {
    if (legalModal) legalModal.classList.remove('active');
  }

  function switchLegalTab(tab) {
    const tabs = {
      terms: { btn: tabLegalTerms, view: viewLegalTerms, title: 'Terms & Conditions' },
      privacy: { btn: tabLegalPrivacy, view: viewLegalPrivacy, title: 'Privacy Policy' },
      refund: { btn: tabLegalRefund, view: viewLegalRefund, title: 'Refund Policy' },
      contact: { btn: tabLegalContact, view: viewLegalContact, title: 'Contact & Grievance' }
    };

    Object.keys(tabs).forEach(k => {
      tabs[k].btn?.classList.remove('active');
      tabs[k].view?.classList.remove('active');
    });

    const activeItem = tabs[tab] || tabs.terms;
    activeItem.btn?.classList.add('active');
    activeItem.view?.classList.add('active');
    if (legalModalTitle) legalModalTitle.textContent = activeItem.title;
  }

  function checkLegalHash() {
    const hash = window.location.hash.toLowerCase();
    if (hash === '#terms') openLegalModal('terms');
    else if (hash === '#privacy') openLegalModal('privacy');
    else if (hash === '#refund') openLegalModal('refund');
    else if (hash === '#contact') openLegalModal('contact');
  }

  function highlightOsDownload() {
    const ua = navigator.userAgent || '';
    const isWin = /Windows/i.test(ua);
    const dlMac = document.getElementById('dlMacHero');
    const dlWin = document.getElementById('dlWinHero');
    if (isWin && dlWin) {
      dlWin.classList.add('recommended');
    } else if (dlMac) {
      dlMac.classList.add('recommended');
    }

    const installModal = document.getElementById('installGuideModal');
    const installMac = document.getElementById('installGuideMac');
    const installWin = document.getElementById('installGuideWin');
    const installTitle = document.getElementById('installGuideTitle');
    const btnCloseGuide = document.getElementById('btnCloseInstallGuide');
    const btnDoneGuide = document.getElementById('btnInstallGuideDone');
    const btnCopyMacFix = document.getElementById('btnCopyMacFix');

    document.querySelectorAll('.js-dl-trigger').forEach((link) => {
      link.addEventListener('click', () => {
        const os = link.getAttribute('data-os');
        if (installTitle) {
          installTitle.textContent = os === 'win'
            ? 'Downloading for Windows (.exe)'
            : 'Downloading for Mac (.dmg)';
        }
        if (installMac) installMac.style.display = os === 'win' ? 'none' : 'flex';
        if (installWin) installWin.style.display = os === 'win' ? 'flex' : 'none';
        if (installModal) installModal.classList.add('active');
      });
    });

    btnCopyMacFix?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText('xattr -cr /Applications/TunnelSnap.app');
        btnCopyMacFix.textContent = 'Copied!';
        setTimeout(() => { btnCopyMacFix.textContent = 'Copy'; }, 1500);
      } catch (e) {}
    });

    btnCloseGuide?.addEventListener('click', () => installModal?.classList.remove('active'));
    btnDoneGuide?.addEventListener('click', () => installModal?.classList.remove('active'));
    installModal?.addEventListener('click', (e) => {
      if (e.target === installModal) installModal.classList.remove('active');
    });
  }

  // DOM Ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { highlightOsDownload(); init(); });
  } else {
    highlightOsDownload();
    init();
  }
})();
