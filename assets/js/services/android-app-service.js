import { auth, storage } from "../firebase.js";
import { getDocument, setDocument, serverTimestamp } from "../db.js";
import {
  getDownloadURL,
  getMetadata,
  ref,
  deleteObject,
  uploadBytesResumable
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

const COLLECTION = "config";
const DOC_ID = "appAndroid";
const STORAGE_FOLDER = "app-releases";
const MAX_APK_BYTES = 250 * 1024 * 1024;

function cleanText(value = "", maxLength = 1000) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function cleanFileName(value = "") {
  const normalized = String(value || "ministerio-seven.apk")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 196);
  const base = normalized.replace(/\.apk$/i, "") || "ministerio-seven";
  return `${base.slice(0, 196)}.apk`;
}

function normalizeRelease(raw = null) {
  if (!raw) return null;
  return {
    id: DOC_ID,
    visible: raw.visible === true,
    version: cleanText(raw.version, 40),
    description: cleanText(raw.description, 1000),
    releaseNotes: cleanText(raw.releaseNotes, 3000),
    downloadUrl: /^https:\/\/firebasestorage\.googleapis\.com\//i.test(String(raw.downloadUrl || ""))
      ? String(raw.downloadUrl).slice(0, 2000)
      : "",
    storagePath: cleanText(raw.storagePath, 500),
    fileName: cleanText(raw.fileName, 200),
    fileSize: Number.isSafeInteger(raw.fileSize) && raw.fileSize >= 0 ? raw.fileSize : 0,
    sha256: /^[a-f0-9]{64}$/i.test(String(raw.sha256 || "")) ? String(raw.sha256).toLowerCase() : "",
    updatedAt: raw.updatedAt || null,
    updatedBy: cleanText(raw.updatedBy, 128)
  };
}

export function getMaxApkBytes() {
  return MAX_APK_BYTES;
}

export async function getAndroidAppRelease() {
  return normalizeRelease(await getDocument(COLLECTION, DOC_ID));
}

export function validateApkFile(file) {
  if (!(file instanceof File)) throw new Error("Selecione o arquivo APK do aplicativo.");
  if (!/\.apk$/i.test(file.name)) throw new Error("O arquivo precisa ter a extensão .apk.");
  if (!file.size) throw new Error("O APK selecionado está vazio.");
  if (file.size > MAX_APK_BYTES) throw new Error("O APK ultrapassa o limite de 250 MB.");
  return true;
}

async function validateApkSignature(file) {
  const bytes = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]);
  if (!isZip) throw new Error("O arquivo não parece ser um APK válido. Gere novamente o APK assinado do Android.");
}

async function calculateSha256(file) {
  if (!globalThis.crypto?.subtle) return "";
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function uploadAndroidApk(file, version = "", onProgress = null) {
  validateApkFile(file);
  await validateApkSignature(file);
  const safeVersion = cleanText(version, 40)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "nova-versao";
  const fileName = cleanFileName(`ministerio-seven-${safeVersion}-${Date.now()}.apk`);
  const storagePath = `${STORAGE_FOLDER}/${fileName}`;
  const storageRef = ref(storage, storagePath);
  const sha256Promise = calculateSha256(file).catch((error) => {
    console.warn("Não foi possível calcular o SHA-256 do APK.", error);
    return "";
  });
  const uploadTask = uploadBytesResumable(storageRef, file, {
    contentType: "application/vnd.android.package-archive",
    contentDisposition: `attachment; filename="${fileName}"`,
    customMetadata: {
      app: "ministerio-seven",
      version: cleanText(version, 40)
    }
  });

  await new Promise((resolve, reject) => {
    uploadTask.on("state_changed", (snapshot) => {
      const progress = snapshot.totalBytes ? (snapshot.bytesTransferred / snapshot.totalBytes) * 100 : 0;
      onProgress?.(Math.max(0, Math.min(100, progress)));
    }, reject, resolve);
  });

  const [downloadUrl, metadata, sha256] = await Promise.all([
    getDownloadURL(storageRef),
    getMetadata(storageRef),
    sha256Promise
  ]);

  return {
    downloadUrl,
    storagePath,
    fileName,
    fileSize: Number(metadata.size || file.size),
    sha256
  };
}

export async function removeAndroidApk(storagePath = "") {
  const normalized = cleanText(storagePath, 500);
  if (!/^app-releases\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.apk$/.test(normalized)) return false;
  await deleteObject(ref(storage, normalized));
  return true;
}

export async function saveAndroidAppRelease(payload = {}) {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) throw new Error("Faça login novamente antes de salvar.");
  const data = {
    visible: payload.visible === true,
    version: cleanText(payload.version, 40),
    description: cleanText(payload.description, 1000),
    releaseNotes: cleanText(payload.releaseNotes, 3000),
    downloadUrl: cleanText(payload.downloadUrl, 2000),
    storagePath: cleanText(payload.storagePath, 500),
    fileName: cleanFileName(payload.fileName || "ministerio-seven.apk"),
    fileSize: Math.max(0, Math.trunc(Number(payload.fileSize) || 0)),
    sha256: /^[a-f0-9]{64}$/i.test(String(payload.sha256 || "")) ? String(payload.sha256).toLowerCase() : "",
    updatedAt: serverTimestamp(),
    updatedBy: currentUser.uid
  };

  if (data.visible && (!data.version || !data.downloadUrl || !data.storagePath || !data.fileSize)) {
    throw new Error("Envie um APK válido antes de deixar o aplicativo visível no site.");
  }
  if (data.downloadUrl && !/^https:\/\/firebasestorage\.googleapis\.com\//i.test(data.downloadUrl)) {
    throw new Error("O link do APK precisa ter sido gerado pelo Firebase Storage.");
  }

  await setDocument(COLLECTION, DOC_ID, data);
  return normalizeRelease(data);
}
