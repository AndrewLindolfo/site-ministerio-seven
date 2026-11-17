import { auth, storage } from "../firebase.js";
import { addDocument, deleteDocument, getCollection, normalizeText, serverTimestamp, updateDocument } from "../db.js";
import { getYoutubeVideoId } from "../lib/youtube-url.js";
import { deleteObject, getDownloadURL, getMetadata, ref, uploadBytesResumable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

const COLLECTION = "tutoriaisSite";
const STORAGE_FOLDER = "tutorial-videos";
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const clean = (value = "", max = 160) => String(value ?? "").trim().slice(0, max);

function normalizeTutorial(item = {}) {
  const source = item.source === "upload" ? "upload" : "youtube";
  return { ...item, source, title: clean(item.title), youtubeId: clean(item.youtubeId, 11), youtubeUrl: clean(item.youtubeUrl, 500), storagePath: clean(item.storagePath, 500), downloadUrl: clean(item.downloadUrl, 2000), fileName: clean(item.fileName, 200), fileSize: Number.isSafeInteger(item.fileSize) ? item.fileSize : 0, contentType: clean(item.contentType, 100), order: Number(item.order) || 0 };
}

function safeFileName(value = "video.mp4") {
  const normalized = String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[^a-zA-Z0-9]+|[-.]+$/g, "").slice(0, 180);
  const base = normalized.replace(/\.mp4$/i, "") || "tutorial";
  return `${base.slice(0, 180)}.mp4`;
}

function validOrder(value) {
  const order = Number(value);
  if (!Number.isInteger(order) || order < 1 || order > 9999) throw new Error("Informe uma ordem inteira entre 1 e 9999.");
  return order;
}

export async function listTutorials() {
  const rows = await getCollection(COLLECTION, { orderBy: { field: "order", direction: "asc" } });
  return rows.map(normalizeTutorial)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "pt-BR"));
}

export async function saveTutorial(payload = {}, id = "") {
  const title = clean(payload.title);
  const source = payload.source === "upload" ? "upload" : "youtube";
  const order = validOrder(payload.order);
  if (!title) throw new Error("Informe o nome do vídeo.");
  if ((await listTutorials()).some((item) => item.id !== id && item.order === order)) throw new Error(`A ordem ${order} já está sendo usada por outro vídeo.`);
  const data = { title, normalizedTitle: normalizeText(title).slice(0, 160), source, youtubeId: "", youtubeUrl: "", storagePath: "", downloadUrl: "", fileName: "", fileSize: 0, contentType: "", order, updatedAt: serverTimestamp() };
  if (source === "youtube") {
    const youtubeId = getYoutubeVideoId(payload.youtubeUrl);
    if (!youtubeId) throw new Error("Informe um link válido do YouTube.");
    data.youtubeId = youtubeId;
    data.youtubeUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  } else {
    data.storagePath = clean(payload.storagePath, 500);
    data.downloadUrl = clean(payload.downloadUrl, 2000);
    data.fileName = safeFileName(payload.fileName);
    data.fileSize = Math.trunc(Number(payload.fileSize) || 0);
    data.contentType = "video/mp4";
    if (!data.storagePath || !data.downloadUrl || data.fileSize < 1 || data.fileSize > MAX_VIDEO_BYTES) throw new Error("Envie um vídeo MP4 válido antes de salvar.");
  }
  if (id) { await updateDocument(COLLECTION, id, data); return id; }
  return addDocument(COLLECTION, { ...data, createdAt: serverTimestamp() });
}

export async function removeTutorial(id = "") { if (id) await deleteDocument(COLLECTION, id); }

export function getMaxTutorialVideoBytes() { return MAX_VIDEO_BYTES; }
export function validateTutorialVideo(file) {
  if (!(file instanceof File)) throw new Error("Selecione um vídeo MP4.");
  if (!/\.mp4$/i.test(file.name) || (file.type && file.type !== "video/mp4")) throw new Error("O vídeo precisa estar no formato MP4.");
  if (!file.size) throw new Error("O vídeo selecionado está vazio.");
  if (file.size > MAX_VIDEO_BYTES) throw new Error("O vídeo ultrapassa o limite de 500 MB.");
  return true;
}
export async function uploadTutorialVideo(file, onProgress = null) {
  validateTutorialVideo(file);
  const uid = clean(auth.currentUser?.uid, 128);
  if (!uid) throw new Error("Faça login novamente antes de enviar o vídeo.");
  const fileName = `${Date.now()}-${safeFileName(file.name)}`;
  const storagePath = `${STORAGE_FOLDER}/${uid}/${fileName}`;
  const storageRef = ref(storage, storagePath);
  const task = uploadBytesResumable(storageRef, file, { contentType: "video/mp4", contentDisposition: "inline", customMetadata: { app: "ministerio-seven", module: "tutoriais" } });
  await new Promise((resolve, reject) => task.on("state_changed", (snapshot) => { const progress = snapshot.totalBytes ? snapshot.bytesTransferred / snapshot.totalBytes * 100 : 0; onProgress?.(Math.max(0, Math.min(100, progress))); }, reject, resolve));
  const [downloadUrl, metadata] = await Promise.all([getDownloadURL(storageRef), getMetadata(storageRef)]);
  return { storagePath, downloadUrl, fileName: safeFileName(file.name), fileSize: Number(metadata.size || file.size), contentType: "video/mp4" };
}
export async function removeTutorialVideo(storagePath = "") {
  const path = clean(storagePath, 500);
  if (!/^tutorial-videos\/[A-Za-z0-9_-]{1,128}\/[0-9]{10,16}-[A-Za-z0-9][A-Za-z0-9._-]{0,195}\.mp4$/.test(path)) return false;
  await deleteObject(ref(storage, path));
  return true;
}
