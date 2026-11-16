import { watchAuth, getAdminProfileForUser } from "../auth.js";
import { auth } from "../firebase.js";
import { explainFirebaseError } from "../db.js";
import { isPrimaryAdmin } from "../services/admin-permissions-service.js";
import { recordAdminActivity } from "../services/admin-activity-service.js";
import {
  getAndroidAppRelease,
  removeAndroidApk,
  saveAndroidAppRelease,
  uploadAndroidApk,
  validateApkFile
} from "../services/android-app-service.js";

let currentRelease = null;
let canManage = false;
let initialized = false;

function byId(id) { return document.getElementById(id); }

function setStatus(message = "", isError = false) {
  const status = byId("admin-app-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function formatBytes(bytes = 0) {
  const value = Number(bytes) || 0;
  if (!value) return "Arquivo ainda não enviado";
  return `${(value / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

function formatDate(value) {
  const date = typeof value?.toDate === "function" ? value.toDate() : new Date(value || "");
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date);
}

function setProgress(value = 0, label = "Enviando APK…") {
  const normalized = Math.max(0, Math.min(100, Math.round(value)));
  byId("app-upload-progress-wrap")?.classList.remove("hidden");
  byId("app-upload-progress").value = normalized;
  byId("app-upload-progress-value").textContent = `${normalized}%`;
  byId("app-upload-progress-label").textContent = label;
}

function hideProgress() {
  byId("app-upload-progress-wrap")?.classList.add("hidden");
}

function renderRelease() {
  const hasFile = Boolean(currentRelease?.downloadUrl && currentRelease?.fileSize);
  byId("app-visible").checked = currentRelease?.visible === true;
  byId("app-version").value = currentRelease?.version || "";
  byId("app-description").value = currentRelease?.description || "";
  byId("app-release-notes").value = currentRelease?.releaseNotes || "";
  byId("app-publish-badge").textContent = currentRelease?.visible ? "Publicado no site" : "Não publicado";
  byId("app-publish-badge").classList.toggle("is-hidden", !currentRelease?.visible);
  byId("app-current-release").classList.toggle("hidden", !hasFile);
  if (hasFile) {
    byId("app-current-version").textContent = currentRelease.version || "Sem versão";
    byId("app-current-meta").textContent = [formatBytes(currentRelease.fileSize), formatDate(currentRelease.updatedAt)].filter(Boolean).join(" • ");
    byId("app-current-download").href = currentRelease.downloadUrl;
    byId("app-current-download").setAttribute("download", currentRelease.fileName || "ministerio-seven.apk");
  }
}

async function loadRelease() {
  setStatus("Carregando aplicativo…");
  currentRelease = await getAndroidAppRelease();
  renderRelease();
  setStatus(currentRelease?.downloadUrl ? "Aplicativo carregado." : "Nenhum APK foi publicado ainda.");
}

function releasePayload(uploaded = null) {
  return {
    visible: byId("app-visible").checked,
    version: byId("app-version").value.trim(),
    description: byId("app-description").value.trim(),
    releaseNotes: byId("app-release-notes").value.trim(),
    downloadUrl: uploaded?.downloadUrl || currentRelease?.downloadUrl || "",
    storagePath: uploaded?.storagePath || currentRelease?.storagePath || "",
    fileName: uploaded?.fileName || currentRelease?.fileName || "ministerio-seven.apk",
    fileSize: uploaded?.fileSize || currentRelease?.fileSize || 0,
    sha256: uploaded?.sha256 || currentRelease?.sha256 || ""
  };
}

function setFormBusy(busy) {
  byId("admin-app-form")?.querySelectorAll("input, textarea, button").forEach((control) => { control.disabled = busy; });
}

document.addEventListener("DOMContentLoaded", () => {
  byId("app-apk-file")?.addEventListener("change", (event) => {
    const file = event.target.files?.[0] || null;
    byId("app-file-label").textContent = file ? `${file.name} • ${formatBytes(file.size)}` : "Escolha um arquivo .apk de até 250 MB";
    if (file) {
      try { validateApkFile(file); setStatus("APK selecionado. Você já pode salvar; os outros campos são opcionais."); }
      catch (error) { setStatus(error.message, true); }
    }
  });

  byId("admin-app-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!canManage) return setStatus("Somente o administrador principal pode publicar o aplicativo.", true);
    const file = byId("app-apk-file").files?.[0] || null;
    const version = byId("app-version").value.trim();
    if (!file && !currentRelease && byId("app-visible").checked) return setStatus("Selecione um APK antes de publicar.", true);

    setFormBusy(true);
    hideProgress();
    let uploaded = null;
    let releaseSaved = false;
    try {
      // Atualiza as credenciais antes de uma operação longa de Storage. Isso
      // evita bloqueios quando a aba ficou aberta com um token antigo.
      await auth.currentUser?.getIdToken(true);
      if (file) {
        setStatus("Validando e enviando o APK…");
        setProgress(0);
        uploaded = await uploadAndroidApk(file, version, (progress) => setProgress(progress));
        setProgress(100, "Upload concluído. Publicando informações…");
      } else {
        setStatus("Salvando informações…");
      }
      const payload = releasePayload(uploaded);
      await saveAndroidAppRelease(payload);
      releaseSaved = true;
      await recordAdminActivity({
        action: file ? "upload" : "update",
        module: "aplicativo",
        itemId: "appAndroid",
        itemName: payload.version ? `Aplicativo ${payload.version}` : "Aplicativo Android",
        details: `${payload.visible ? "Publicado" : "Oculto"}${file ? ` • ${file.name}` : ""}`
      });
      currentRelease = await getAndroidAppRelease();
      renderRelease();
      byId("app-apk-file").value = "";
      byId("app-file-label").textContent = "Escolha um arquivo .apk de até 250 MB";
      setStatus(file ? "APK enviado e configuração salva com sucesso." : "Configuração salva com sucesso.");
    } catch (error) {
      if (uploaded?.storagePath && !releaseSaved) {
        try { await removeAndroidApk(uploaded.storagePath); }
        catch (cleanupError) { console.warn("Não foi possível remover o upload incompleto.", cleanupError); }
      }
      console.error("Erro ao publicar o aplicativo:", error);
      setStatus(explainFirebaseError(error), true);
    } finally {
      setFormBusy(false);
      window.setTimeout(hideProgress, 1200);
    }
  });
});

watchAuth(async (user) => {
  if (!user?.uid || !user?.email) return;
  try {
    const admin = await getAdminProfileForUser(user);
    canManage = isPrimaryAdmin(admin);
    byId("admin-app-form")?.classList.toggle("hidden", !canManage);
    if (!canManage) return setStatus("Somente o administrador principal pode gerenciar o aplicativo.", true);
    if (!initialized) { initialized = true; await loadRelease(); }
  } catch (error) {
    console.error("Erro ao preparar a página do aplicativo:", error);
    setStatus(explainFirebaseError(error), true);
  }
});
