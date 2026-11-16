import { getAndroidAppRelease } from "../services/android-app-service.js";

const CACHE_KEY = "seven_android_app_release_v1";
let currentRelease = null;
let lastFocusedElement = null;

function byId(id) {
  return document.getElementById(id);
}

function readCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    return parsed?.visible === true && parsed?.downloadUrl ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(release = null) {
  try {
    if (!release?.visible || !release?.downloadUrl) localStorage.removeItem(CACHE_KEY);
    else localStorage.setItem(CACHE_KEY, JSON.stringify({ ...release, updatedAt: null }));
  } catch {}
}

function formatBytes(bytes = 0) {
  const value = Number(bytes) || 0;
  if (!value) return "";
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

function toDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === "function") return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function closeModal() {
  const modal = byId("android-app-modal");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("android-app-modal-open");
  lastFocusedElement?.focus?.();
}

function openModal(trigger = null) {
  if (!currentRelease?.visible || !currentRelease?.downloadUrl) return;
  lastFocusedElement = trigger || document.activeElement;
  const modal = ensureModal();
  fillModal(currentRelease);
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
  document.body.classList.add("android-app-modal-open");
  byId("android-app-modal-close")?.focus();
}

function ensureModal() {
  let modal = byId("android-app-modal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "android-app-modal";
  modal.className = "android-app-modal hidden";
  modal.setAttribute("aria-hidden", "true");
  modal.innerHTML = `
    <div class="android-app-modal__overlay" data-android-app-close></div>
    <section class="android-app-modal__panel" role="dialog" aria-modal="true" aria-labelledby="android-app-modal-title">
      <button type="button" id="android-app-modal-close" class="android-app-modal__close" data-android-app-close aria-label="Fechar">✕</button>
      <div class="android-app-modal__hero">
        <img src="./assets/img/v7/icon_120.png" alt="" width="68" height="68" />
        <div>
          <span class="android-app-modal__eyebrow">Aplicativo oficial para Android</span>
          <h2 id="android-app-modal-title">Ministério Seven</h2>
        </div>
      </div>
      <p id="android-app-description" class="android-app-modal__description"></p>
      <div id="android-app-meta" class="android-app-modal__meta"></div>
      <div id="android-app-notes-box" class="android-app-modal__notes hidden">
        <strong>Novidades desta versão</strong>
        <p id="android-app-release-notes"></p>
      </div>
      <a id="android-app-download-button" class="android-app-modal__download" href="#" rel="noopener">Baixar aplicativo</a>
      <p class="android-app-modal__safety">Baixe o aplicativo somente pelo site oficial do Ministério Seven.</p>
      <details class="android-app-install-guide">
        <summary>Como instalar o APK</summary>
        <ol>
          <li>Toque em <strong>Baixar aplicativo</strong> e aguarde o download.</li>
          <li>Abra o arquivo pela notificação ou pela pasta <strong>Downloads</strong>.</li>
          <li>Se o Android bloquear, toque em <strong>Configurações</strong>.</li>
          <li>Ative <strong>Permitir desta fonte</strong> para o navegador ou aplicativo Arquivos.</li>
          <li>Volte para a instalação e toque em <strong>Instalar</strong>.</li>
        </ol>
        <p>Depois de instalar, você pode desativar novamente a permissão “Permitir desta fonte”.</p>
        <details class="android-app-brand-help">
          <summary>Não conseguiu? Veja por marca</summary>
          <div class="android-app-brand-grid">
            <section><strong>Samsung</strong><p>Configurações → Segurança e privacidade → Mais configurações de segurança → Instalar apps desconhecidos. Em alguns modelos, o Bloqueador Automático também precisa ser desativado temporariamente.</p></section>
            <section><strong>Xiaomi, Redmi e POCO</strong><p>Configurações → Segurança e privacidade → Mais segurança e privacidade → Permissões especiais → Instalar apps desconhecidos.</p></section>
            <section><strong>Motorola e LG</strong><p>Procure nas Configurações por “Instalar apps desconhecidos” e permita para o Chrome ou para o aplicativo Arquivos.</p></section>
          </div>
        </details>
      </details>
    </section>`;
  document.body.appendChild(modal);
  modal.querySelectorAll("[data-android-app-close]").forEach((element) => element.addEventListener("click", closeModal));
  return modal;
}

function fillModal(release) {
  byId("android-app-description").textContent = release.description || "Leve as músicas, cifras e recursos do Ministério Seven com você no Android.";
  const parts = [];
  if (release.version) parts.push(`Versão ${release.version}`);
  const size = formatBytes(release.fileSize);
  if (size) parts.push(size);
  const date = toDate(release.updatedAt);
  if (date) parts.push(`Atualizado em ${new Intl.DateTimeFormat("pt-BR").format(date)}`);
  byId("android-app-meta").textContent = parts.join(" • ");
  const notesBox = byId("android-app-notes-box");
  const notes = String(release.releaseNotes || "").trim();
  notesBox?.classList.toggle("hidden", !notes);
  byId("android-app-release-notes").textContent = notes;
  const button = byId("android-app-download-button");
  button.href = release.downloadUrl;
  button.setAttribute("download", release.fileName || "ministerio-seven.apk");
  button.setAttribute("aria-label", release.version ? `Baixar aplicativo versão ${release.version}` : "Baixar aplicativo");
}

function bindTriggers() {
  document.querySelectorAll("[data-android-app-trigger]").forEach((trigger) => {
    if (trigger.dataset.androidAppBound === "true") return;
    trigger.dataset.androidAppBound = "true";
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      document.getElementById("mobile-menu-overlay")?.click();
      openModal(trigger);
    });
  });
}

function applyRelease(release = null) {
  currentRelease = release?.visible === true && release?.downloadUrl ? release : null;
  document.querySelectorAll("[data-android-app-trigger]").forEach((trigger) => {
    trigger.classList.toggle("hidden", !currentRelease);
    trigger.toggleAttribute("disabled", !currentRelease);
  });
  writeCache(currentRelease);
  if (!currentRelease) closeModal();
}

export function initAndroidAppDownload() {
  bindTriggers();
  applyRelease(readCache());
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !byId("android-app-modal")?.classList.contains("hidden")) closeModal();
  });
  getAndroidAppRelease()
    .then(applyRelease)
    .catch((error) => {
      applyRelease(null);
      if (!String(error?.code || "").includes("permission-denied")) {
        console.error("Não foi possível carregar o aplicativo para download.", error);
      }
    });
}
