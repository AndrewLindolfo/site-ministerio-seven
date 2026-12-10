import { watchAuth, getAdminProfileForUser } from "../auth.js";
import { hasPermission, isPrimaryAdmin } from "../services/admin-permissions-service.js";
import { blockPerson, listRegisteredPeople, unblockPerson } from "../services/people-registry-service.js";
import { recordAdminActivity } from "../services/admin-activity-service.js";
import { describeProvider, profileHasFullName } from "../lib/person-name.js";
import { setCadastroPrefill } from "../lib/cadastro-prefill.js";
import { normalizeHttpsOrLocalUrl } from "../lib/url-safety.js";

const $ = (selector) => document.querySelector(selector);
const FALLBACK_PHOTO = "../assets/img/v7/icon_120.png";
const dateFormatter = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

let people = [];
let viewer = { user: null, admin: null, isPrimary: false, canBlock: false };
let rolesAvailable = true;
let openMenu = null;

function escapeHtml(value = "") {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function normalizeSearch(value = "") {
  return String(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

function setStatus(message = "", error = false) {
  $("#people-status").textContent = message;
  $("#people-status").classList.toggle("error", error);
}

function nameOk(person) {
  return profileHasFullName({ firstName: person.firstName, lastName: person.lastName, displayName: person.name });
}

function formatDate(date) {
  return date ? dateFormatter.format(date) : "—";
}

function personTags(person) {
  const tags = [];
  if (person.isPrimaryAdmin) tags.push({ text: "ADM principal", kind: "adm" });
  else if (person.admin) tags.push({ text: "ADM", kind: "adm" });
  if (person.member) tags.push({ text: person.member.active === false ? "Integrante (inativo)" : "Integrante", kind: "integrante" });
  if (person.blocked) tags.push({ text: "Bloqueado", kind: "bloqueado" });
  if (!nameOk(person)) tags.push({ text: "Nome incompleto", kind: "aviso" });
  return tags;
}

function matchesFilter(person, filter) {
  switch (filter) {
    case "google": return person.provider === "google";
    case "password": return person.provider === "password";
    case "integrantes": return Boolean(person.member);
    case "adms": return Boolean(person.admin);
    case "sem-cargo": return !person.member && !person.admin;
    case "nome-incompleto": return !nameOk(person);
    case "bloqueados": return Boolean(person.blocked);
    default: return true;
  }
}

function visiblePeople() {
  const term = normalizeSearch($("#people-search").value);
  const filter = $("#people-filter").value;
  return people.filter((person) => matchesFilter(person, filter)
    && (!term || normalizeSearch(`${person.name} ${person.email}`).includes(term)));
}

function menuItems(person) {
  const items = [];
  if (viewer.isPrimary) {
    items.push(person.member
      ? { action: "integrante", label: "Abrir no cadastro de integrantes" }
      : { action: "integrante", label: "Registrar como integrante" });
    if (!person.isPrimaryAdmin) {
      items.push(person.admin
        ? { action: "adm", label: "Abrir no cadastro de ADMs" }
        : { action: "adm", label: "Registrar como ADM" });
    }
  }
  if (viewer.canBlock && !person.isPrimaryAdmin && person.uid !== viewer.user?.uid) {
    items.push(person.blocked
      ? { action: "desbloquear", label: "Desbloquear acesso" }
      : { action: "bloquear", label: "Bloquear acesso", danger: true });
  }
  return items;
}

function renderList() {
  const root = $("#people-list");
  const rows = visiblePeople();
  closeMenu();

  root.innerHTML = rows.length ? rows.map((person) => {
    const photo = normalizeHttpsOrLocalUrl(person.photoURL) || FALLBACK_PHOTO;
    const items = menuItems(person);
    return `
    <article class="admin-list-card people-card${person.blocked ? " is-blocked" : ""}" data-uid="${escapeHtml(person.uid)}">
      <img class="people-photo" src="${escapeHtml(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
      <div class="people-info">
        <strong>${person.name ? escapeHtml(person.name) : '<em class="people-noname">Sem nome</em>'}</strong>
        <p class="admin-admin-email">${escapeHtml(person.email)}</p>
        <p class="people-meta">
          <span>Entrou por: ${escapeHtml(describeProvider(person.provider))}</span>
          <span>Cadastro: ${escapeHtml(formatDate(person.createdAt))}</span>
          <span>Último acesso: ${escapeHtml(formatDate(person.lastLoginAt))}</span>
        </p>
        <div class="admin-admin-tags">${personTags(person).map((tag) => `<span class="admin-admin-tag people-tag people-tag--${tag.kind}">${escapeHtml(tag.text)}</span>`).join("")}</div>
      </div>
      ${items.length ? `
      <div class="people-menu">
        <button type="button" class="people-menu-toggle" aria-haspopup="true" aria-expanded="false" aria-label="Opções para ${escapeHtml(person.name || person.email)}" data-menu-uid="${escapeHtml(person.uid)}">⋮</button>
        <div class="people-menu-list hidden" role="menu">
          ${items.map((item) => `<button type="button" role="menuitem" class="${item.danger ? "is-danger" : ""}" data-action="${item.action}" data-uid="${escapeHtml(person.uid)}">${escapeHtml(item.label)}</button>`).join("")}
        </div>
      </div>` : ""}
    </article>`;
  }).join("") : "<p>Nenhuma pessoa encontrada.</p>";

  root.querySelectorAll(".people-photo").forEach((img) => {
    img.addEventListener("error", () => { img.src = FALLBACK_PHOTO; }, { once: true });
  });

  const total = people.length;
  const blocked = people.filter((person) => person.blocked).length;
  let message = `${rows.length} de ${total} pessoa(s)`;
  if (blocked) message += ` • ${blocked} bloqueada(s)`;
  if (!rolesAvailable) message += " • Não foi possível conferir quem é ADM ou integrante.";
  setStatus(message, !rolesAvailable);
}

function closeMenu() {
  if (!openMenu) return;
  openMenu.list.classList.add("hidden");
  openMenu.toggle.setAttribute("aria-expanded", "false");
  openMenu = null;
}

async function handleAction(action, person) {
  if (action === "integrante") {
    setCadastroPrefill("integrante", { name: person.name, email: person.email });
    window.location.href = "./integrantes.html";
    return;
  }
  if (action === "adm") {
    setCadastroPrefill("admin", { name: person.name, email: person.email });
    window.location.href = "./admins.html";
    return;
  }
  if (action === "bloquear") {
    if (!confirm(`Bloquear o acesso de “${person.name || person.email}”? A pessoa será desconectada e não conseguirá mais entrar no site até ser desbloqueada.`)) return;
    setStatus("Bloqueando…");
    try {
      await blockPerson(person, viewer.user);
      recordAdminActivity({ action: "block", module: "pessoas", itemId: person.uid, itemName: person.name || person.email, details: person.email }).catch(() => {});
      person.blocked = { uid: person.uid };
      renderList();
    } catch (error) {
      console.error("Erro ao bloquear:", error);
      setStatus("Não foi possível bloquear agora.", true);
    }
    return;
  }
  if (action === "desbloquear") {
    if (!confirm(`Desbloquear o acesso de “${person.name || person.email}”?`)) return;
    setStatus("Desbloqueando…");
    try {
      await unblockPerson(person.uid);
      recordAdminActivity({ action: "unblock", module: "pessoas", itemId: person.uid, itemName: person.name || person.email, details: person.email }).catch(() => {});
      person.blocked = null;
      renderList();
    } catch (error) {
      console.error("Erro ao desbloquear:", error);
      setStatus("Não foi possível desbloquear agora.", true);
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("#people-search").addEventListener("input", renderList);
  $("#people-filter").addEventListener("change", renderList);

  $("#people-list").addEventListener("click", (event) => {
    const toggle = event.target.closest(".people-menu-toggle");
    if (toggle) {
      event.stopPropagation();
      const list = toggle.nextElementSibling;
      const wasOpen = openMenu?.toggle === toggle;
      closeMenu();
      if (!wasOpen) {
        list.classList.remove("hidden");
        toggle.setAttribute("aria-expanded", "true");
        openMenu = { toggle, list };
        list.querySelector("button")?.focus();
      }
      return;
    }
    const item = event.target.closest("[data-action]");
    if (item) {
      const person = people.find((row) => row.uid === item.dataset.uid);
      closeMenu();
      if (person) handleAction(item.dataset.action, person);
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".people-menu")) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });
});

let loaded = false;
watchAuth(async (user) => {
  if (!user || loaded) return;
  loaded = true;
  setStatus("Carregando pessoas…");
  try {
    const admin = await getAdminProfileForUser(user);
    viewer = {
      user,
      admin,
      isPrimary: isPrimaryAdmin(admin),
      canBlock: hasPermission(admin, "pessoas", "block")
    };
    const result = await listRegisteredPeople();
    people = result.rows;
    rolesAvailable = result.rolesAvailable;
    renderList();
  } catch (error) {
    console.error("Erro ao carregar pessoas:", error);
    loaded = false;
    setStatus("Não foi possível carregar a lista de pessoas.", true);
  }
});
