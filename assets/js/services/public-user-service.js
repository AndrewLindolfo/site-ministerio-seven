import { getDocument, setDocument, serverTimestamp } from "../db.js";
import { normalizeHttpsOrLocalUrl } from "../lib/url-safety.js";
import { normalizeProviderId, splitFullName } from "../lib/person-name.js";

const COLLECTION = "usuariosPublicos";
export const BLOCKED_USERS_COLLECTION = "usuariosBloqueados";
const SYNC_SESSION_PREFIX = "seven_user_record_synced_";
const LOCAL_PREFIX = "seven_public_user_profile_";
const CACHE_TTL_MS = 5 * 60 * 1000;

function normalizeString(value = "", maxLength = 200) {
  return String(value ?? "").trim().slice(0, maxLength);
}

export function normalizeProfilePhotoUrl(value = "") {
  return normalizeHttpsOrLocalUrl(value, 2000);
}

function normalizeProfile(data = {}) {
  const firstName = normalizeString(data.firstName, 80);
  const lastName = normalizeString(data.lastName, 120);
  return {
    firstName,
    lastName,
    displayName: normalizeString(data.displayName || [firstName, lastName].filter(Boolean).join(" "), 200),
    email: normalizeString(data.email, 320).toLowerCase(),
    phone: normalizeString(data.phone, 30),
    photoURL: normalizeProfilePhotoUrl(data.photoURL)
  };
}

function localKey(uid = "") {
  return `${LOCAL_PREFIX}${uid}`;
}

function readLocalProfile(uid = "") {
  try {
    const raw = localStorage.getItem(localKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { profile: normalizeProfile(parsed), cachedAt: Number(parsed.cachedAt || 0) };
  } catch {
    return null;
  }
}

function writeLocalProfile(uid = "", profile = {}) {
  try {
    localStorage.setItem(localKey(uid), JSON.stringify({ ...normalizeProfile(profile), cachedAt: Date.now() }));
  } catch {}
}

export async function getPublicUserProfile(uid = "") {
  if (!uid) return null;
  const local = readLocalProfile(uid);
  if (local && Date.now() - local.cachedAt <= CACHE_TTL_MS) return local.profile;
  try {
    const remote = await getDocument(COLLECTION, uid);
    if (remote) {
      const normalized = { ...remote, ...normalizeProfile(remote) };
      writeLocalProfile(uid, normalized);
      return normalized;
    }
  } catch (error) {
    console.warn("Perfil público remoto indisponível, usando fallback local:", error);
  }
  return local?.profile || null;
}

export async function savePublicUserProfile(uid = "", data = {}) {
  if (!uid) throw new Error("UID ausente.");

  const payload = {
    ...normalizeProfile(data),
    updatedAt: serverTimestamp()
  };

  try {
    await setDocument(COLLECTION, uid, payload, { merge: true });
  } catch (error) {
    console.warn("Não foi possível salvar perfil público no Firestore, usando fallback local:", error);
  }

  writeLocalProfile(uid, payload);

  return uid;
}

function wasSyncedThisSession(uid = "") {
  try {
    return sessionStorage.getItem(`${SYNC_SESSION_PREFIX}${uid}`) === "1";
  } catch {
    return false;
  }
}

function markSyncedThisSession(uid = "") {
  try {
    sessionStorage.setItem(`${SYNC_SESSION_PREFIX}${uid}`, "1");
  } catch {}
}

// Garante que toda pessoa que entra no site tenha uma ficha em usuariosPublicos
// (nome, e-mail, forma de login, data do cadastro e último acesso). Grava no
// máximo uma vez por sessão do navegador para economizar escritas.
export async function syncUserRecord(user = null, options = {}) {
  const uid = String(user?.uid || "").trim();
  const email = String(user?.email || "").trim().toLowerCase();
  if (!uid || !email) return null;

  let remote = null;
  try {
    remote = await getDocument(COLLECTION, uid);
  } catch (error) {
    console.warn("Não foi possível ler a ficha do usuário:", error);
  }

  if (remote && remote.provider && remote.createdAt && wasSyncedThisSession(uid) && options.force !== true) {
    return { ...remote, ...normalizeProfile(remote) };
  }

  const fromAccount = splitFullName(user.displayName || "");
  const base = normalizeProfile(remote || {
    firstName: fromAccount.firstName,
    lastName: fromAccount.lastName,
    displayName: user.displayName || "",
    phone: "",
    photoURL: user.photoURL || ""
  });

  // Quem entrou com Google e ainda não tem nome na ficha recebe o nome da conta.
  if (!base.firstName && !base.lastName && user.displayName) {
    base.firstName = fromAccount.firstName.slice(0, 80);
    base.lastName = fromAccount.lastName.slice(0, 120);
    base.displayName = String(user.displayName).trim().slice(0, 200);
  }
  if (!base.photoURL && user.photoURL) base.photoURL = normalizeProfilePhotoUrl(user.photoURL);
  base.email = email;

  const payload = {
    ...base,
    provider: normalizeProviderId(user) || String(remote?.provider || "").slice(0, 40),
    lastLoginAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  if (!remote?.createdAt) payload.createdAt = serverTimestamp();

  try {
    await setDocument(COLLECTION, uid, payload, { merge: true });
    markSyncedThisSession(uid);
  } catch (error) {
    console.warn("Não foi possível atualizar a ficha do usuário:", error);
  }

  writeLocalProfile(uid, base);
  return { ...(remote || {}), ...base, provider: payload.provider };
}

export async function isUserBlocked(uid = "") {
  if (!uid) return false;
  try {
    return Boolean(await getDocument(BLOCKED_USERS_COLLECTION, uid));
  } catch (error) {
    console.warn("Não foi possível verificar bloqueio do usuário:", error);
    return false;
  }
}
