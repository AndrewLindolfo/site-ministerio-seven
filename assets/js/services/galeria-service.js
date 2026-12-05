// Cliente da API da galeria própria (Álbuns Seven).
// A API confere o login pelo token do Firebase e o papel (ADM / integrante) pelo próprio Firestore do site.
import { auth } from "../firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { SITE_CONFIG } from "../config.js";

// Só em teste local (localhost) dá para apontar para outra API: localStorage.galeriaApiBase = "http://localhost:8080"
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const apiLocal = LOCAL ? localStorage.getItem("galeriaApiBase") : "";
export const GALERIA_API = String(apiLocal || SITE_CONFIG.gallery?.apiBase || "").replace(/\/+$/, "");

export function urlGaleria(caminho = "") {
  if (!caminho) return "";
  return /^https?:/i.test(caminho) ? caminho : GALERIA_API + caminho;
}

export async function tokenAtual() {
  if (LOCAL && localStorage.getItem("galeriaTokenTeste")) return localStorage.getItem("galeriaTokenTeste"); // só com o servidor-dev
  await auth.authStateReady?.();
  const user = auth.currentUser;
  return user ? user.getIdToken() : null;
}

export function observarLogin(callback) {
  return onAuthStateChanged(auth, callback);
}

async function chamar(caminho, { metodo = "GET", corpo } = {}) {
  const token = await tokenAtual();
  let resposta;
  try {
    resposta = await fetch(GALERIA_API + caminho, {
      method: metodo,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(corpo !== undefined ? { "Content-Type": "application/json" } : {})
      },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined
    });
  } catch {
    throw new Error("Não foi possível falar com o servidor da galeria. Verifique sua internet e tente de novo.");
  }
  const json = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    const erro = new Error(json.erro || `Erro ${resposta.status} no servidor da galeria.`);
    erro.status = resposta.status;
    throw erro;
  }
  return json;
}

export const galeria = {
  eu: () => chamar("/eu"),
  listarAlbuns: async () => (await chamar("/albuns")).albuns || [],
  obterAlbum: async (id) => (await chamar(`/albuns/${encodeURIComponent(id)}`)).album,
  criarAlbum: async (dados) => (await chamar("/albuns", { metodo: "POST", corpo: dados })).album,
  atualizarAlbum: async (id, dados) => (await chamar(`/albuns/${encodeURIComponent(id)}`, { metodo: "PATCH", corpo: dados })).album,
  excluirAlbum: (id) => chamar(`/albuns/${encodeURIComponent(id)}`, { metodo: "DELETE" }),
  listarMidias: (id, cursor = "", limite = 60) =>
    chamar(`/albuns/${encodeURIComponent(id)}/midias?limite=${limite}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
  excluirMidia: (id) => chamar(`/midias/${encodeURIComponent(id)}`, { metodo: "DELETE" }),
  /** Permissões da galeria de cada integrante (só ADM). */
  permissoesIntegrantes: async () => (await chamar("/permissoes-integrantes")).permissoes || [],
  salvarPermissoesIntegrante: async (email, permissoes) =>
    (await chamar(`/permissoes-integrantes/${encodeURIComponent(email)}`, { metodo: "PUT", corpo: permissoes })).permissoes,
  /** Pede um .zip (ids = null: álbum inteiro). Devolve { url, arquivos, tamanho }. */
  pedirZip: (id, ids = null) => chamar(`/albuns/${encodeURIComponent(id)}/zip`, { metodo: "POST", corpo: ids ? { ids } : {} })
};

export function formatarDuracao(segundos) {
  const s = Math.max(0, Math.round(Number(segundos) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** "2026-12-14" -> "14 de dezembro de 2026" (sem data: ""). */
export function formatarData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return "";
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" });
}

export function formatarTamanho(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1).replace(".", ",")} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}
