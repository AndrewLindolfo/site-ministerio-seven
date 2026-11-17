import { addDocument, deleteDocument, getCollection, normalizeText, serverTimestamp, updateDocument } from "../db.js";
import { getYoutubeVideoId } from "../lib/youtube-url.js";

const COLLECTION = "tutoriaisSite";
const clean = (value = "", max = 160) => String(value ?? "").trim().slice(0, max);

function validOrder(value) {
  const order = Number(value);
  if (!Number.isInteger(order) || order < 1 || order > 9999) throw new Error("Informe uma ordem inteira entre 1 e 9999.");
  return order;
}

export async function listTutorials() {
  const rows = await getCollection(COLLECTION, { orderBy: { field: "order", direction: "asc" } });
  return rows.map((item) => ({ ...item, title: clean(item.title), youtubeId: clean(item.youtubeId, 11), youtubeUrl: clean(item.youtubeUrl, 200), order: Number(item.order) || 0 }))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "pt-BR"));
}

export async function saveTutorial(payload = {}, id = "") {
  const title = clean(payload.title);
  const youtubeId = getYoutubeVideoId(payload.youtubeUrl);
  const order = validOrder(payload.order);
  if (!title) throw new Error("Informe o nome do vídeo.");
  if (!youtubeId) throw new Error("Informe um link válido do YouTube.");
  if ((await listTutorials()).some((item) => item.id !== id && item.order === order)) throw new Error(`A ordem ${order} já está sendo usada por outro vídeo.`);
  const data = { title, normalizedTitle: normalizeText(title).slice(0, 160), youtubeId, youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}`, order, updatedAt: serverTimestamp() };
  if (id) { await updateDocument(COLLECTION, id, data); return id; }
  return addDocument(COLLECTION, { ...data, createdAt: serverTimestamp() });
}

export async function removeTutorial(id = "") { if (id) await deleteDocument(COLLECTION, id); }
