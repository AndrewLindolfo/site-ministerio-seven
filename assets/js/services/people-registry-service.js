import { deleteDocument, getCollection, serverTimestamp, setDocument } from "../db.js";
import { BLOCKED_USERS_COLLECTION } from "./public-user-service.js";

const PEOPLE_COLLECTION = "usuariosPublicos";

function normalizeEmail(value = "") {
  return String(value || "").trim().toLowerCase();
}

export function timestampToDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function safeCollection(name) {
  try {
    return { ok: true, rows: await getCollection(name) };
  } catch (error) {
    console.warn(`Não foi possível ler ${name}:`, error);
    return { ok: false, rows: [] };
  }
}

// Junta as fichas de quem entrou no site com bloqueios, ADMs e integrantes.
export async function listRegisteredPeople() {
  const people = await getCollection(PEOPLE_COLLECTION);
  const [blocked, admins, members] = await Promise.all([
    safeCollection(BLOCKED_USERS_COLLECTION),
    safeCollection("admins"),
    safeCollection("integrantes")
  ]);

  const blockedByUid = new Map(blocked.rows.map((row) => [row.id, row]));
  const adminsByEmail = new Map(admins.rows
    .filter((row) => row.active !== false && row.ativo !== false)
    .map((row) => [normalizeEmail(row.email), row]));
  const membersByEmail = new Map(members.rows.map((row) => [normalizeEmail(row.email), row]));

  const rows = people.map((person) => {
    const email = normalizeEmail(person.email);
    const admin = adminsByEmail.get(email) || null;
    const member = membersByEmail.get(email) || null;
    const name = String(person.displayName || [person.firstName, person.lastName].filter(Boolean).join(" ") || "").trim();
    return {
      uid: person.id,
      name,
      email,
      phone: String(person.phone || ""),
      photoURL: String(person.photoURL || ""),
      provider: String(person.provider || ""),
      createdAt: timestampToDate(person.createdAt),
      lastLoginAt: timestampToDate(person.lastLoginAt),
      firstName: String(person.firstName || ""),
      lastName: String(person.lastName || ""),
      blocked: blockedByUid.get(person.id) || null,
      admin,
      isPrimaryAdmin: Boolean(admin && (admin.id === "master" || admin.isPrimary === true)),
      member
    };
  });

  rows.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "pt-BR", { sensitivity: "base" }));
  return {
    rows,
    rolesAvailable: admins.ok && members.ok,
    blockedAvailable: blocked.ok
  };
}

export async function blockPerson(person = {}, actor = {}) {
  if (!person.uid) throw new Error("Pessoa inválida.");
  await setDocument(BLOCKED_USERS_COLLECTION, person.uid, {
    uid: person.uid,
    email: normalizeEmail(person.email).slice(0, 254),
    name: String(person.name || person.email || "Sem nome").trim().slice(0, 200),
    blockedAt: serverTimestamp(),
    blockedByUid: String(actor.uid || ""),
    blockedByEmail: normalizeEmail(actor.email)
  });
}

export async function unblockPerson(uid = "") {
  if (!uid) throw new Error("Pessoa inválida.");
  await deleteDocument(BLOCKED_USERS_COLLECTION, uid);
}
