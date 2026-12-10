import { auth, provider } from "./firebase.js";
import { getAdminProfileForUser } from "./auth.js";
import {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getPublicUserProfile, isUserBlocked, normalizeProfilePhotoUrl, syncUserRecord } from "./services/public-user-service.js";
import { getMemberProfileForUser, memberCanViewTutorials } from "./services/member-permissions-service.js";
import {
  clearPublicAuthPreview,
  ensurePublicUserSlot,
  writePublicAuthPreview
} from "./modules/public-auth-shell.js";
import { cleanPersonName, hasFullName, profileHasFullName } from "./lib/person-name.js";
import { getPageName } from "./lib/page-route.js";

let currentUser = null;
let currentMenu = null;
let firebaseAuthUnsubscribe = null;
let lastFirebaseUser = null;
let authStateKnown = false;
const authSubscribers = new Set();
const ADMIN_CACHE_PREFIX = "seven_public_admin_status_";
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;
let authReadyResolver = null;
let authModalPreviousFocus = null;
let publicAuthInitialized = false;
const authReadyPromise = new Promise((resolve) => {
  authReadyResolver = resolve;
});
const AFTER_PROFILE_KEY = "seven_after_profile_url";
// Enquanto a conta por e-mail/senha é criada, o nome ainda está sendo gravado
// na conta; o observador de login espera essa etapa terminar.
let signupGate = null;

function normalize(email = "") {
  return String(email || "").trim().toLowerCase();
}

function $(selector) {
  return document.querySelector(selector);
}

function readAdminStatus(uid = "") {
  try {
    const raw = sessionStorage.getItem(`${ADMIN_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - Number(parsed.savedAt || 0) > ADMIN_CACHE_TTL_MS) return null;
    return parsed.isAdmin === true;
  } catch {
    return null;
  }
}

function writeAdminStatus(uid = "", isAdmin = false) {
  try {
    sessionStorage.setItem(`${ADMIN_CACHE_PREFIX}${uid}`, JSON.stringify({ isAdmin, savedAt: Date.now() }));
  } catch {}
}

async function resolveAdminStatus(user) {
  const cached = readAdminStatus(user?.uid || "");
  if (cached !== null) return cached;
  const isAdmin = Boolean(await getAdminProfileForUser(user));
  writeAdminStatus(user?.uid || "", isAdmin);
  return isAdmin;
}

function ensureAuthModal() {
  if ($("#public-auth-modal")) return;

  const modal = document.createElement("div");
  modal.id = "public-auth-modal";
  modal.className = "public-auth-modal hidden";
  modal.setAttribute("aria-hidden", "true");
  modal.innerHTML = `
    <div class="public-auth-modal__overlay" data-close-public-auth="1"></div>
    <div class="public-auth-modal__panel" role="dialog" aria-modal="true" aria-labelledby="public-auth-modal-title">
      <button type="button" class="public-auth-modal__close" data-close-public-auth="1" aria-label="Fechar">✕</button>
      <div class="public-auth-modal__eyebrow">Ministério Seven</div>
      <h2 id="public-auth-modal-title">Entrar</h2>
      <p class="public-auth-modal__text">Faça login para acessar favoritos, playlists e recursos pessoais do site.</p>
      <button type="button" id="public-google-login-button" class="public-auth-modal__google-btn">
        <span class="public-auth-modal__google-icon" aria-hidden="true"><img src="/assets/img/ui/logo-g-login.png" alt="" class="public-auth-modal__google-image" /></span>
        <span>Continuar com Google</span>
      </button>
      <div class="public-auth-modal__divider"><span>ou use seu e-mail</span></div>
      <div class="public-auth-modal__tabs" role="tablist">
        <button type="button" class="is-active" data-public-auth-tab="login" role="tab" aria-selected="true">Entrar</button>
        <button type="button" data-public-auth-tab="signup" role="tab" aria-selected="false">Criar conta</button>
      </div>
      <form id="public-email-login-form" class="public-auth-modal__form" novalidate>
        <label><span>E-mail</span><input type="email" id="public-login-email" autocomplete="email" maxlength="254" required /></label>
        <label><span>Senha</span><input type="password" id="public-login-password" autocomplete="current-password" maxlength="128" required /></label>
        <button type="submit" class="public-auth-modal__submit">Entrar</button>
        <button type="button" id="public-forgot-password" class="public-auth-modal__link">Esqueci minha senha</button>
      </form>
      <form id="public-email-signup-form" class="public-auth-modal__form hidden" novalidate>
        <label><span>Nome e sobrenome</span><input type="text" id="public-signup-name" autocomplete="name" maxlength="200" required placeholder="Ex.: Maria Souza" /></label>
        <label><span>E-mail</span><input type="email" id="public-signup-email" autocomplete="email" maxlength="254" required /></label>
        <label><span>Senha (mínimo 8 caracteres)</span><input type="password" id="public-signup-password" autocomplete="new-password" minlength="8" maxlength="128" required /></label>
        <label><span>Repita a senha</span><input type="password" id="public-signup-password2" autocomplete="new-password" minlength="8" maxlength="128" required /></label>
        <button type="submit" class="public-auth-modal__submit">Criar conta</button>
      </form>
      <p id="public-auth-status" class="public-auth-modal__status" role="status" aria-live="polite"></p>
      <p class="public-auth-modal__footnote">O login não é obrigatório para navegar no site. Ele é usado apenas para recursos pessoais.</p>
    </div>
  `;

  document.body.appendChild(modal);

  modal.querySelectorAll("[data-close-public-auth='1']").forEach((node) => {
    node.addEventListener("click", closePublicAuthModal);
  });

  $("#public-google-login-button")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await loginPublicUser();
      closePublicAuthModal();
    } catch (error) {
      console.error("Erro ao fazer login público:", error);
      const code = String(error?.code || "");
      if (code !== "auth/popup-closed-by-user") {
        alert(code === "auth/popup-blocked"
          ? "O navegador bloqueou a janela do Google. Libere pop-ups e tente novamente."
          : "Não foi possível entrar com Google. Tente novamente.");
      }
    } finally {
      button.disabled = false;
    }
  });

  bindEmailAuthForms(modal);
}

function setModalStatus(message = "", isError = false) {
  const status = $("#public-auth-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", Boolean(message) && isError);
}

function describeEmailAuthError(error) {
  const code = String(error?.code || "");
  if (code === "auth/email-already-in-use") return "Este e-mail já tem conta. Use \"Entrar\" ou \"Continuar com Google\", se foi assim que você se cadastrou.";
  if (code === "auth/invalid-email") return "Digite um e-mail válido.";
  if (code === "auth/weak-password" || code === "auth/password-does-not-meet-requirements") return "Escolha uma senha mais forte (mínimo 8 caracteres).";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") return "E-mail ou senha inválidos.";
  if (code === "auth/user-disabled") return "Esta conta foi desativada.";
  if (code === "auth/too-many-requests") return "Muitas tentativas. Aguarde alguns minutos e tente novamente.";
  if (code === "auth/operation-not-allowed") return "O cadastro por e-mail e senha ainda não está ativado no site.";
  if (code === "auth/network-request-failed") return "Sem conexão. Verifique sua internet e tente novamente.";
  return "Não foi possível concluir agora. Tente novamente.";
}

function switchAuthTab(tab = "login") {
  document.querySelectorAll("[data-public-auth-tab]").forEach((button) => {
    const active = button.dataset.publicAuthTab === tab;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  });
  $("#public-email-login-form")?.classList.toggle("hidden", tab !== "login");
  $("#public-email-signup-form")?.classList.toggle("hidden", tab !== "signup");
  setModalStatus("");
}

function setFormBusy(form, busy) {
  form?.querySelectorAll("input, button").forEach((control) => { control.disabled = busy; });
}

function bindEmailAuthForms(modal) {
  modal.querySelectorAll("[data-public-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => switchAuthTab(button.dataset.publicAuthTab));
  });

  $("#public-email-login-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String($("#public-login-email")?.value || "").trim().toLowerCase();
    const password = String($("#public-login-password")?.value || "");
    if (!email || !password) {
      setModalStatus("Preencha e-mail e senha.", true);
      return;
    }
    setFormBusy(form, true);
    setModalStatus("Entrando…");
    try {
      await signInWithEmailAndPassword(auth, email, password);
      form.reset();
      setModalStatus("");
      closePublicAuthModal();
    } catch (error) {
      setModalStatus(describeEmailAuthError(error), true);
    } finally {
      setFormBusy(form, false);
    }
  });

  $("#public-forgot-password")?.addEventListener("click", async () => {
    const email = String($("#public-login-email")?.value || "").trim().toLowerCase();
    if (!email) {
      setModalStatus("Digite seu e-mail no campo acima e toque de novo em \"Esqueci minha senha\".", true);
      $("#public-login-email")?.focus();
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (error) {
      if (String(error?.code || "") === "auth/invalid-email") {
        setModalStatus(describeEmailAuthError(error), true);
        return;
      }
    }
    setModalStatus("Se existir uma conta com esse e-mail, enviamos um link para criar uma nova senha.");
  });

  $("#public-email-signup-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const name = cleanPersonName($("#public-signup-name")?.value || "");
    const email = String($("#public-signup-email")?.value || "").trim().toLowerCase();
    const password = String($("#public-signup-password")?.value || "");
    const confirm = String($("#public-signup-password2")?.value || "");
    if (!hasFullName(name)) {
      setModalStatus("Digite pelo menos seu nome e sobrenome.", true);
      $("#public-signup-name")?.focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setModalStatus("Digite um e-mail válido.", true);
      return;
    }
    if (password.length < 8) {
      setModalStatus("A senha precisa ter pelo menos 8 caracteres.", true);
      return;
    }
    if (password !== confirm) {
      setModalStatus("As duas senhas não são iguais.", true);
      return;
    }
    setFormBusy(form, true);
    setModalStatus("Criando sua conta…");
    signupGate = (async () => {
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName: name.slice(0, 200) });
      try {
        await sendEmailVerification(credential.user);
      } catch (error) {
        console.warn("Não foi possível enviar o e-mail de confirmação.", error);
      }
      return credential.user;
    })();
    try {
      await signupGate;
      form.reset();
      setModalStatus("");
      closePublicAuthModal();
      alert("Conta criada! Enviamos um e-mail para confirmar seu endereço.");
    } catch (error) {
      setModalStatus(describeEmailAuthError(error), true);
    } finally {
      signupGate = null;
      setFormBusy(form, false);
    }
  });
}

export function openPublicAuthModal() {
  ensureAuthModal();
  authModalPreviousFocus = document.activeElement;
  const modal = $("#public-auth-modal");
  modal?.classList.remove("hidden");
  modal?.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  $("#public-google-login-button")?.focus();
}

export function closePublicAuthModal() {
  const modal = $("#public-auth-modal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
  if (authModalPreviousFocus instanceof HTMLElement) authModalPreviousFocus.focus();
  authModalPreviousFocus = null;
}

function closeUserMenu() {
  currentMenu?.classList.add("hidden");
  $("#public-user-toggle")?.setAttribute("aria-expanded", "false");
}

async function buildProfileData(user, record = null) {
  const email = normalize(user?.email || "");
  const profile = record || await getPublicUserProfile(user?.uid || "");
  const firstName = profile?.firstName || user?.displayName?.split(" ")?.[0] || "";
  const lastName = profile?.lastName || user?.displayName?.split(" ").slice(1).join(" ") || "";

  return {
    uid: user?.uid || "",
    email,
    photoURL: normalizeProfilePhotoUrl(profile?.photoURL || user?.photoURL) || "/assets/img/v7/icon_120.png",
    firstName,
    lastName,
    displayName: profile?.displayName || user?.displayName || [firstName, lastName].filter(Boolean).join(" "),
    phone: profile?.phone || "",
    isAdmin: false,
    isMember: false,
    canViewTutorials: false,
    isNewProfile: !profile
  };
}

async function renderLoggedOut(slot) {
  clearPublicAuthPreview();
  slot.innerHTML = `
    <button type="button" id="public-login-button" class="public-login-button public-login-button--image-only" aria-label="Entrar">
      <img src="/assets/img/ui/login-user-preto.png" alt="Entrar" class="public-login-button__image public-login-button__image--light" />
      <img src="/assets/img/ui/login-user-branco.png" alt="Entrar" class="public-login-button__image public-login-button__image--dark" />
    </button>`;
  $("#public-login-button")?.addEventListener("click", openPublicAuthModal);
}

async function renderLoggedIn(slot, profile) {
  writePublicAuthPreview(profile);
  slot.innerHTML = `
    <div class="public-user-menu">
      <button type="button" id="public-user-toggle" class="public-user-toggle" aria-label="Minha conta" aria-expanded="false">
        <img alt="Conta" class="public-user-avatar" />
      </button>
      <div id="public-user-dropdown" class="public-user-dropdown hidden">
        <a href="./conta.html">Minha conta</a>
        <a href="./favoritos.html">Favoritos</a>
        <a href="./playlists.html">Playlists</a>
        <button type="button" id="public-logout-button">Sair</button>
      </div>
    </div>
  `;

  const toggle = $("#public-user-toggle");
  const dropdown = $("#public-user-dropdown");
  const avatar = slot.querySelector(".public-user-avatar");
  if (avatar) avatar.src = profile.photoURL;
  if (profile.isAdmin && dropdown) {
    const adminLink = document.createElement("a");
    adminLink.href = "./admin/index.html";
    adminLink.className = "public-user-admin-link";
    adminLink.textContent = "Admin";
    dropdown.insertBefore(adminLink, dropdown.lastElementChild);
  }
  if (profile.isMember && dropdown) {
    const rehearsalLink = document.createElement("a");
    rehearsalLink.href = "./ensaios.html";
    rehearsalLink.className = "public-user-member-link";
    rehearsalLink.textContent = "Ensaios";
    dropdown.insertBefore(rehearsalLink, dropdown.lastElementChild);
  }
  if (profile.canViewTutorials && dropdown) {
    const tutorialsLink = document.createElement("a");
    tutorialsLink.href = "./tutoriais.html";
    tutorialsLink.className = "public-user-member-link";
    tutorialsLink.textContent = "Tutoriais do Site";
    dropdown.insertBefore(tutorialsLink, dropdown.lastElementChild);
  }
  currentMenu = dropdown;

  toggle?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const hidden = dropdown?.classList.toggle("hidden") ?? true;
    toggle.setAttribute("aria-expanded", hidden ? "false" : "true");
  });

  $("#public-logout-button")?.addEventListener("click", async () => {
    await signOut(auth);
    closeUserMenu();
    if (window.location.pathname.includes("/conta.html")) {
      window.location.href = "./index.html";
    }
  });
}

async function renderHeaderAuth(user) {
  const slot = ensurePublicUserSlot();

  if (!user) {
    currentUser = null;
    if (slot) await renderLoggedOut(slot);
    return;
  }

  if (signupGate) {
    try { await signupGate; } catch {}
  }

  if (await isUserBlocked(user.uid)) {
    currentUser = null;
    await signOut(auth);
    alert("Seu acesso ao site foi bloqueado pela administração do Ministério Seven.");
    return;
  }

  const record = await syncUserRecord(user);
  const [profileResult, adminResult, memberResult] = await Promise.allSettled([
    buildProfileData(user, record),
    resolveAdminStatus(user),
    getMemberProfileForUser(user)
  ]);
  if (profileResult.status !== "fulfilled") throw profileResult.reason;
  const profile = profileResult.value;
  profile.isNewProfile = false;
  if (adminResult.status === "fulfilled") profile.isAdmin = Boolean(adminResult.value);
  else console.warn("Não foi possível verificar o acesso administrativo.", adminResult.reason);
  if (memberResult.status === "fulfilled") {
    profile.isMember = Boolean(memberResult.value);
    profile.canViewTutorials = memberCanViewTutorials(memberResult.value);
  } else {
    console.warn("Não foi possível verificar o acesso de integrante.", memberResult.reason);
  }
  currentUser = { ...profile, firebaseUser: user };
  if (slot) await renderLoggedIn(slot, profile);
  enforceProfileCompletion(profile);
}

// Quem ainda não tem nome e sobrenome é levado ao "Minha conta" e só segue
// depois de preencher.
function enforceProfileCompletion(profile) {
  if (profileHasFullName(profile)) return;
  if (getPageName(window.location.pathname) === "conta") return;
  try {
    sessionStorage.setItem(AFTER_PROFILE_KEY, window.location.href);
  } catch {}
  window.location.href = "/conta?completar=1";
}

export function takeAfterProfileUrl() {
  try {
    const url = sessionStorage.getItem(AFTER_PROFILE_KEY) || "";
    sessionStorage.removeItem(AFTER_PROFILE_KEY);
    const parsed = url ? new URL(url) : null;
    return parsed && parsed.origin === window.location.origin ? parsed.href : "";
  } catch {
    return "";
  }
}

async function handleAuthState(user) {
  lastFirebaseUser = user;
  await renderHeaderAuth(user);
  authStateKnown = true;
  if (authReadyResolver) {
    authReadyResolver(currentUser);
    authReadyResolver = null;
  }
  for (const callback of authSubscribers) {
    try {
      await callback(user);
    } catch (error) {
      console.error("Erro em observador de autenticação pública.", error);
    }
  }
}

function ensureAuthWatcher() {
  if (firebaseAuthUnsubscribe) return;
  firebaseAuthUnsubscribe = onAuthStateChanged(auth, (user) => {
    handleAuthState(user).catch((error) => {
      console.error("Erro ao processar autenticação pública.", error);
    });
  });
}

export async function loginPublicUser() {
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function logoutPublicUser() {
  await signOut(auth);
}

export function getCurrentPublicUser() {
  return currentUser;
}

export function watchPublicAuth(callback) {
  ensureAuthWatcher();
  if (typeof callback !== "function") return () => {};
  authSubscribers.add(callback);
  if (authStateKnown) {
    queueMicrotask(() => {
      Promise.resolve(callback(lastFirebaseUser)).catch((error) => {
        console.error("Erro em observador de autenticação pública.", error);
      });
    });
  }
  return () => authSubscribers.delete(callback);
}

export function whenPublicAuthReady() {
  return authReadyPromise;
}

export function requirePublicLogin(onReady) {
  if (currentUser?.uid) {
    if (typeof onReady === "function") onReady(currentUser);
    return true;
  }
  openPublicAuthModal();
  return false;
}

export function initPublicAuth() {
  if (publicAuthInitialized) return;
  publicAuthInitialized = true;
  ensureAuthModal();
  ensureAuthWatcher();

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".public-user-menu")) closeUserMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeUserMenu();
      closePublicAuthModal();
    }
  });
}
