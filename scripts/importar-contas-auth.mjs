// Importação única: cria a ficha (usuariosPublicos) de quem já tinha conta no
// Firebase Authentication antes da página "Pessoas cadastradas" existir.
//
// Uso (na pasta do projeto, no PowerShell):
//   gcloud auth application-default login      (uma vez, com a conta dona do Firebase)
//   node scripts/importar-contas-auth.mjs              -> só mostra o que faria
//   node scripts/importar-contas-auth.mjs --aplicar    -> grava no Firestore
//   --projeto=ministerio-seven-site                    -> usa o site oficial
//
// Padrão: projeto de TESTE (ministerio-seven-teste). Fichas que já
// existem não têm nome, telefone ou foto alterados: só ganham forma de login,
// data de cadastro e último acesso quando esses campos estiverem faltando.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ALLOWED_PROJECTS = ["ministerio-seven-teste", "ministerio-seven-site"];
const projectArg = process.argv.find((arg) => arg.startsWith("--projeto="));
const PROJECT_ID = projectArg ? projectArg.slice("--projeto=".length) : "ministerio-seven-teste";
if (!ALLOWED_PROJECTS.includes(PROJECT_ID)) {
  console.error(`Projeto não permitido: ${PROJECT_ID}. Use um destes: ${ALLOWED_PROJECTS.join(", ")}`);
  process.exit(1);
}
const COLLECTION = "usuariosPublicos";
const apply = process.argv.includes("--aplicar");

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "..", "functions", "package.json"));
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");

initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
const auth = getAuth();
const db = getFirestore();

function providerOf(user) {
  const ids = (user.providerData || []).map((item) => item.providerId);
  if (ids.includes("google.com")) return "google";
  if (ids.includes("password")) return "password";
  return String(ids[0] || "").slice(0, 40);
}

function toTimestamp(text) {
  const date = text ? new Date(text) : null;
  return date && !Number.isNaN(date.getTime()) ? Timestamp.fromDate(date) : null;
}

function splitName(value = "") {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  if (!clean) return { firstName: "", lastName: "" };
  const [firstName, ...rest] = clean.split(" ");
  return { firstName: firstName.slice(0, 80), lastName: rest.join(" ").slice(0, 120) };
}

async function* allUsers() {
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    yield* page.users;
    pageToken = page.pageToken;
  } while (pageToken);
}

const summary = { total: 0, created: 0, completed: 0, unchanged: 0, skipped: 0 };

for await (const user of allUsers()) {
  summary.total += 1;
  const email = String(user.email || "").trim().toLowerCase();
  if (!email) {
    summary.skipped += 1;
    console.log(`- ignorado (sem e-mail): ${user.uid}`);
    continue;
  }

  const ref = db.collection(COLLECTION).doc(user.uid);
  const snap = await ref.get();
  const createdAt = toTimestamp(user.metadata.creationTime);
  const lastLoginAt = toTimestamp(user.metadata.lastSignInTime) || createdAt;
  const provider = providerOf(user);

  if (!snap.exists) {
    const { firstName, lastName } = splitName(user.displayName);
    const data = {
      firstName,
      lastName,
      displayName: String(user.displayName || "").trim().slice(0, 200),
      email,
      phone: "",
      photoURL: String(user.photoURL || "").startsWith("https://") ? String(user.photoURL).slice(0, 2000) : "",
      provider,
      createdAt: createdAt || Timestamp.now(),
      lastLoginAt: lastLoginAt || Timestamp.now(),
      updatedAt: Timestamp.now()
    };
    summary.created += 1;
    console.log(`+ nova ficha: ${email} (${provider || "?"})${data.displayName ? "" : " — sem nome, será pedido no próximo acesso"}`);
    if (apply) await ref.set(data);
    continue;
  }

  const current = snap.data();
  const patch = {};
  if (!current.provider && provider) patch.provider = provider;
  if (!current.createdAt && createdAt) patch.createdAt = createdAt;
  if (!current.lastLoginAt && lastLoginAt) patch.lastLoginAt = lastLoginAt;
  if (Object.keys(patch).length) {
    summary.completed += 1;
    console.log(`~ completar ficha: ${email} (${Object.keys(patch).join(", ")})`);
    if (apply) await ref.set(patch, { merge: true });
  } else {
    summary.unchanged += 1;
  }
}

console.log("");
console.log(`Projeto: ${PROJECT_ID}`);
console.log(`Contas no Authentication: ${summary.total}`);
console.log(`Fichas novas: ${summary.created} | Fichas completadas: ${summary.completed} | Já estavam certas: ${summary.unchanged} | Ignoradas: ${summary.skipped}`);
console.log(apply ? "Gravado no Firestore." : "Nada foi gravado. Rode de novo com --aplicar para gravar.");
