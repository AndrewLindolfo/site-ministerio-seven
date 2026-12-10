import {
  cloneDefaultMemberPermissions,
  getEffectiveMemberPermissions,
  listMembers,
  removeMember,
  saveMember
} from "../services/member-permissions-service.js";
import { watchAuth } from "../auth.js";
import { galeria } from "../services/galeria-service.js";
import { takeCadastroPrefill } from "../lib/cadastro-prefill.js";

const $ = (selector) => document.querySelector(selector);
let members = [];
let pendingPrefill = takeCadastroPrefill("integrante");
// permissões da galeria ficam no servidor da galeria (por e-mail).
// undefined = carregando; null = servidor fora do ar; Map = carregadas
let permissoesGaleria;
const GALERIA_CHAVES = ["criar", "editar", "excluir", "publicar", "excluirMidia", "capa"];
const GALERIA_NOMES = { criar: "Criar álbuns", editar: "Editar álbuns", excluir: "Excluir álbuns", publicar: "Publicar álbuns", excluirMidia: "Excluir fotos", capa: "Escolher capa" };
const AVISO_GALERIA = "Todo integrante ativo pode ver os álbuns e enviar fotos e vídeos. Libere abaixo o que mais ele pode fazer.";

function galeriaDe(email) {
  return permissoesGaleria?.get(String(email || "").trim().toLowerCase()) || null;
}

function lerGaleria() {
  return Object.fromEntries([...document.querySelectorAll("[data-galeria-permission]")].map((i) => [i.dataset.galeriaPermission, i.checked === true]));
}

function escreverGaleria(email = "") {
  const p = galeriaDe(email);
  document.querySelectorAll("[data-galeria-permission]").forEach((input) => {
    input.checked = p?.[input.dataset.galeriaPermission] === true;
    input.disabled = !(permissoesGaleria instanceof Map);
  });
  $("#member-galeria-aviso").textContent = permissoesGaleria === undefined
    ? "Carregando permissões da galeria…"
    : permissoesGaleria === null
      ? "Não foi possível falar com o servidor da galeria agora. As permissões de fotos não podem ser alteradas neste momento; o resto do cadastro funciona normalmente."
      : AVISO_GALERIA;
  $("#member-galeria-aviso").classList.toggle("error", permissoesGaleria === null);
}

async function carregarGaleria() {
  try {
    const lista = await galeria.permissoesIntegrantes();
    permissoesGaleria = new Map(lista.map((p) => [p.email, p]));
  } catch {
    permissoesGaleria = null;
  }
}

function escapeHtml(value = "") {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function setStatus(message = "", error = false) {
  $("#member-status").textContent = message;
  $("#member-status").classList.toggle("error", error);
}

function readPermissions() {
  const permissions = cloneDefaultMemberPermissions();
  document.querySelectorAll("[data-member-permission]").forEach((input) => {
    const [moduleKey, permissionKey] = input.dataset.memberPermission.split(".");
    if (permissions[moduleKey] && permissionKey in permissions[moduleKey]) {
      permissions[moduleKey][permissionKey] = input.checked === true;
    }
  });
  return permissions;
}

function writePermissions(member = null) {
  const permissions = getEffectiveMemberPermissions(member);
  document.querySelectorAll("[data-member-permission]").forEach((input) => {
    const [moduleKey, permissionKey] = input.dataset.memberPermission.split(".");
    input.checked = permissions?.[moduleKey]?.[permissionKey] === true;
  });
}

function resetForm() {
  $("#member-id").value = "";
  $("#member-name").value = "";
  $("#member-email").value = "";
  $("#member-active").checked = true;
  $("#member-uid-status").textContent = "No primeiro login válido, a conta Google será vinculada automaticamente a este integrante.";
  writePermissions();
  escreverGaleria();
}

// Vindo de "Pessoas cadastradas": abre o cadastro com nome e e-mail preenchidos.
function applyPrefill() {
  const prefill = pendingPrefill;
  if (!prefill?.email) return;
  pendingPrefill = null;
  const existing = members.find((item) => String(item.email || "").toLowerCase() === prefill.email);
  if (existing) {
    document.querySelector(`[data-edit-member="${CSS.escape(existing.id)}"]`)?.click();
    $("#member-prefill-text").textContent = "Esta pessoa já é integrante. Os dados dela foram abertos para edição.";
  } else {
    resetForm();
    $("#member-name").value = prefill.name || "";
    $("#member-email").value = prefill.email;
    escreverGaleria(prefill.email);
    $("#member-prefill-text").textContent = "Nome e e-mail já foram preenchidos.";
  }
  $("#member-prefill-note").classList.remove("hidden");
  $("#member-name").focus();
}

function permissionTags(member) {
  const permissions = getEffectiveMemberPermissions(member);
  const tags = Object.entries(permissions.ensaios)
    .filter(([, enabled]) => enabled)
    .map(([key]) => ({ create: "Criar ensaio", edit: "Editar ensaio", delete: "Excluir ensaio" }[key]));
  if (permissions.tutoriais.view) tags.push("Ver tutoriais");
  const g = galeriaDe(member.email);
  if (g) GALERIA_CHAVES.filter((k) => g[k]).forEach((k) => tags.push(GALERIA_NOMES[k]));
  return tags;
}

function renderList() {
  const root = $("#member-list");
  root.innerHTML = members.length ? members.map((member) => `
    <article class="admin-list-card">
      <div>
        <strong>${escapeHtml(member.name)}</strong>
        <p class="admin-admin-email">${escapeHtml(member.email)}</p>
        <p class="admin-admin-email">${member.active ? "Ativo" : "Inativo"} • ${member.uid ? "Conta vinculada" : "Aguardando primeiro login"}</p>
        <div class="admin-admin-tags">${permissionTags(member).map((tag) => `<span class="admin-admin-tag">${tag}</span>`).join("") || '<span class="admin-admin-tag">Somente visualização</span>'}</div>
      </div>
      <div class="admin-list-actions"><button type="button" class="button-outline" data-edit-member="${escapeHtml(member.id)}">Editar</button><button type="button" class="button-danger" data-delete-member="${escapeHtml(member.id)}">Excluir</button></div>
    </article>`).join("") : "<p>Nenhum integrante cadastrado.</p>";
  setStatus(members.length ? `${members.length} integrante(s) cadastrado(s).` : "");
  root.querySelectorAll("[data-edit-member]").forEach((button) => button.addEventListener("click", () => {
    const member = members.find((item) => item.id === button.dataset.editMember);
    if (!member) return;
    $("#member-id").value = member.id;
    $("#member-name").value = member.name || "";
    $("#member-email").value = member.email || "";
    $("#member-active").checked = member.active === true;
    $("#member-uid-status").textContent = member.uid ? "Esta conta Google já está vinculada ao integrante." : "Aguardando o primeiro login desta conta Google.";
    writePermissions(member);
    escreverGaleria(member.email);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  root.querySelectorAll("[data-delete-member]").forEach((button) => button.addEventListener("click", async () => {
    const member = members.find((item) => item.id === button.dataset.deleteMember);
    if (!member || !confirm(`Excluir o integrante “${member.name}”?`)) return;
    button.disabled = true;
    try {
      await removeMember(member.id);
      // tira também as permissões da galeria (se o servidor estiver no ar)
      if (galeriaDe(member.email)) {
        await galeria.salvarPermissoesIntegrante(member.email, Object.fromEntries(GALERIA_CHAVES.map((k) => [k, false]))).catch(() => {});
        permissoesGaleria?.delete(String(member.email).trim().toLowerCase());
      }
      members = members.filter((item) => item.id !== member.id);
      renderList();
    } catch (error) {
      setStatus(error?.message || "Não foi possível excluir o integrante.", true);
      button.disabled = false;
    }
  }));
}

document.addEventListener("DOMContentLoaded", async () => {
  resetForm();
  $("#member-reset").addEventListener("click", resetForm);
  $("#member-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = { name: $("#member-name").value, email: $("#member-email").value, active: $("#member-active").checked, permissions: readPermissions() };
    const existingId = $("#member-id").value;
    const galeriaAntes = galeriaDe(payload.email);
    const galeriaNova = lerGaleria();
    const mudouGaleria = permissoesGaleria instanceof Map && GALERIA_CHAVES.some((k) => (galeriaAntes?.[k] === true) !== galeriaNova[k]);
    form.querySelectorAll("input, button").forEach((control) => control.disabled = true);
    setStatus("Salvando integrante…");
    try {
      await saveMember(payload, existingId);
      let avisoGaleria = "";
      if (mudouGaleria) {
        try {
          const salvo = await galeria.salvarPermissoesIntegrante(payload.email, galeriaNova);
          permissoesGaleria.set(salvo.email, salvo);
        } catch (erro) {
          avisoGaleria = ` Mas as permissões da galeria não foram salvas: ${erro.message}`;
        }
      }
      resetForm();
      members = await listMembers();
      renderList();
      setStatus(`Integrante salvo com sucesso.${avisoGaleria}`, Boolean(avisoGaleria));
    } catch (error) {
      setStatus(error?.message || "Não foi possível salvar o integrante.", true);
    } finally {
      form.querySelectorAll("input, button").forEach((control) => control.disabled = false);
      if (!(permissoesGaleria instanceof Map)) document.querySelectorAll("[data-galeria-permission]").forEach((i) => { i.disabled = true; });
    }
  });
});

let loaded = false;
watchAuth(async (user) => {
  if (!user || loaded) return;
  try {
    setStatus("Carregando integrantes…");
    const [lista] = await Promise.all([listMembers(), carregarGaleria()]);
    members = lista;
    escreverGaleria($("#member-email").value);
    renderList();
    loaded = true;
    applyPrefill();
  } catch (error) {
    setStatus(error?.message || "Não foi possível carregar os integrantes.", true);
  }
});
