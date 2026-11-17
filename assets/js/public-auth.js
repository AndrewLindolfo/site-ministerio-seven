import { auth, provider } from "./firebase.js";
import { getAdminProfileForUser } from "./auth.js";
import {
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getPublicUserProfile, normalizeProfilePhotoUrl, savePublicUserProfile } from "./services/public-user-service.js";
import { getMemberProfileForUser, memberCanViewTutorials } from "./services/member-permissions-service.js";
import {
  clearPublicAuthPreview,
  ensurePublicUserSlot,
  writePublicAuthPreview
} from "./modules/public-auth-shell.js";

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

async function buildProfileData(user) {
  const email = normalize(user?.email || "");
  const profile = await getPublicUserProfile(user?.uid || "");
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

  const [profileResult, adminResult, memberResult] = await Promise.allSettled([
    buildProfileData(user),
    resolveAdminStatus(user),
    getMemberProfileForUser(user)
  ]);
  if (profileResult.status !== "fulfilled") throw profileResult.reason;
  const profile = profileResult.value;
  if (adminResult.status === "fulfilled") profile.isAdmin = Boolean(adminResult.value);
  else console.warn("Não foi possível verificar o acesso administrativo.", adminResult.reason);
  if (memberResult.status === "fulfilled") {
    profile.isMember = Boolean(memberResult.value);
    profile.canViewTutorials = memberCanViewTutorials(memberResult.value);
  }
  else console.warn("Não foi possível verificar o acesso de integrante.", memberResult.reason);
  currentUser = { ...profile, firebaseUser: user };
  if (profile.isNewProfile) {
    await savePublicUserProfile(profile.uid, {
      firstName: profile.firstName,
      lastName: profile.lastName,
      displayName: profile.displayName,
      email: profile.email,
      phone: profile.phone,
      photoURL: profile.photoURL
    });
  }
  if (slot) await renderLoggedIn(slot, profile);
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
