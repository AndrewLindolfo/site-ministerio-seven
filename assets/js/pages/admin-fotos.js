import { watchAuth, getAdminProfileForUser } from "../auth.js";
import { explainFirebaseError } from "../db.js";
import { hasPermission } from "../services/admin-permissions-service.js";
import { listAlbuns, saveAlbum, removeAlbum } from "../services/albuns-service.js";
import { isGoogleDriveFileUrl, isGooglePhotosShortUrl } from "../utils/google-drive-links.js";
import { recordAdminActivity } from "../services/admin-activity-service.js";
import { galeria, urlGaleria, formatarData } from "../services/galeria-service.js";
import { icone, comIcone } from "../icones-galeria.js";

const $ = (selector) => document.querySelector(selector);
let currentAdmin = null;
let currentEditing = null;
let allAlbums = [];
let sevenAlbums = [];
let sevenError = "";
let sevenEditing = null;
let hasInitialized = false;

function setStatus(message = "", isError = false) {
  const status = $("#admin-fotos-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function can(action) {
  return hasPermission(currentAdmin, "fotos", action);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

function albumPageUrl(id) {
  return `../album.html?id=${encodeURIComponent(id)}`;
}

// ---------------------------------------------------------------- Google Fotos (fluxo original)

function getCoverWarning(coverUrl = "") {
  if (isGooglePhotosShortUrl(coverUrl)) return "Link curto do Google Fotos normalmente não é imagem direta. Prefira um arquivo no Google Drive ou uma URL direta de imagem.";
  if (isGoogleDriveFileUrl(coverUrl)) return "Link do Google Drive detectado. Ao salvar, ele será convertido automaticamente para imagem direta.";
  return "";
}

function renderWarning(root, coverUrl = "") {
  if (!root) return;
  root.replaceChildren();
  const warning = getCoverWarning(coverUrl);
  if (!warning) return;
  const message = document.createElement("p");
  message.className = "admin-form-warning";
  message.textContent = warning;
  root.append(message);
}

function openModal(id) {
  $(id)?.classList.remove("hidden");
  document.body.classList.add("modal-open");
}

function closeModal(id) {
  $(id)?.classList.add("hidden");
  if (!document.querySelector(".admin-modal:not(.hidden)")) document.body.classList.remove("modal-open");
}

function ensureAlbumModal() {
  if ($("#album-modal")) return;
  const modal = document.createElement("div");
  modal.id = "album-modal";
  modal.className = "admin-modal hidden";
  modal.innerHTML = `
    <div class="admin-modal-overlay" data-close-album-modal="1"></div>
    <div class="admin-modal-panel" role="dialog" aria-modal="true" aria-labelledby="album-modal-title">
      <div class="admin-modal-header">
        <h2 id="album-modal-title">Novo álbum</h2>
        <button type="button" class="admin-modal-close" data-close-album-modal="1" aria-label="Fechar">✕</button>
      </div>
      <form id="album-form" class="admin-modal-form">
        <input type="hidden" id="album-id" />
        <label><span>Título do álbum</span><input type="text" id="album-title" maxlength="200" required /></label>
        <label><span>Link do álbum</span><input type="url" id="album-url" maxlength="1000" required /></label>
        <label><span>Link da capa (opcional)</span><input type="url" id="album-cover-url" maxlength="1000" /></label>
        <div id="album-cover-warning-wrap"></div>
        <div class="admin-modal-actions">
          <button type="button" class="button-outline" id="album-cancel">Cancelar</button>
          <button type="submit" class="button-primary" id="album-save">Salvar</button>
        </div>
      </form>
    </div>`;
  document.body.append(modal);
  modal.querySelectorAll("[data-close-album-modal='1']").forEach((element) => element.addEventListener("click", closeAlbumModal));
  $("#album-cancel")?.addEventListener("click", closeAlbumModal);
  $("#album-cover-url")?.addEventListener("input", (event) => renderWarning($("#album-cover-warning-wrap"), event.target.value));
  $("#album-form")?.addEventListener("submit", onSubmitAlbumForm);
}

function openAlbumModal(item = null) {
  if (!can(item?.id ? "edit" : "create")) return setStatus("Você não tem permissão para esta ação.", true);
  ensureAlbumModal();
  currentEditing = item;
  $("#album-id").value = item?.id || "";
  $("#album-title").value = item?.title || "";
  $("#album-url").value = item?.albumUrl || "";
  $("#album-cover-url").value = item?.coverUrl || "";
  $("#album-modal-title").textContent = item?.id ? "Editar álbum do Google Fotos" : "Novo álbum do Google Fotos";
  renderWarning($("#album-cover-warning-wrap"), item?.coverUrl || "");
  openModal("#album-modal");
  $("#album-title")?.focus();
}

function closeAlbumModal() {
  closeModal("#album-modal");
  currentEditing = null;
}

async function onSubmitAlbumForm(event) {
  event.preventDefault();
  const id = $("#album-id").value.trim();
  if (!can(id ? "edit" : "create")) return setStatus("Você não tem permissão para salvar este álbum.", true);
  const payload = {
    title: $("#album-title").value.trim(),
    albumUrl: $("#album-url").value.trim(),
    coverUrl: $("#album-cover-url").value.trim(),
    active: id ? currentEditing?.active !== false : true
  };
  const save = $("#album-save");
  save.disabled = true;
  try {
    setStatus("Salvando álbum…");
    const savedId = await saveAlbum(payload, id);
    await recordAdminActivity({ action: id ? "update" : "create", module: "fotos", itemId: savedId, itemName: payload.title });
    closeAlbumModal();
    await loadAlbums();
    setStatus("Álbum salvo com sucesso.");
  } catch (error) {
    console.error("Erro ao salvar álbum:", error);
    setStatus(explainFirebaseError(error), true);
  } finally {
    save.disabled = false;
  }
}

function buildAlbumCard(item) {
  const card = document.createElement("div");
  card.className = "admin-list-card";
  const details = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = item.title || "Álbum sem título";
  details.append(title);
  if (item.albumUrl) {
    const url = document.createElement("p");
    url.textContent = item.albumUrl;
    details.append(url);
  }
  const warningWrap = document.createElement("div");
  renderWarning(warningWrap, item.coverUrl || "");
  details.append(warningWrap);
  const actions = document.createElement("div");
  actions.className = "admin-list-actions";
  if (can("edit")) {
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "button-outline";
    comIcone(edit, "edit", "Editar");
    edit.addEventListener("click", () => openAlbumModal(item));
    actions.append(edit);
  }
  if (can("delete")) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button-danger";
    comIcone(remove, "delete", "Excluir");
    remove.addEventListener("click", async () => {
      if (!confirm(`Excluir o álbum “${item.title || "Sem título"}”?`)) return;
      remove.disabled = true;
      try {
        await removeAlbum(item.id);
        await recordAdminActivity({ action: "delete", module: "fotos", itemId: item.id, itemName: item.title || "Álbum" });
        allAlbums = allAlbums.filter((album) => album.id !== item.id);
        renderList();
        setStatus("Álbum excluído com sucesso.");
      } catch (error) {
        console.error("Erro ao excluir álbum:", error);
        setStatus(explainFirebaseError(error), true);
        remove.disabled = false;
      }
    });
    actions.append(remove);
  }
  card.append(details, actions);
  return card;
}

// ---------------------------------------------------------------- escolha do tipo

function ensureTypeModal() {
  if ($("#album-type-modal")) return;
  const fechar = () => closeModal("#album-type-modal");
  const opcao = (nomeIcone, titulo, texto, acao) => el("button", { type: "button", class: "album-type-option", onclick: () => { fechar(); acao(); } },
    el("span", { class: "album-type-icone" }, icone(nomeIcone)), el("strong", { text: titulo }), el("span", { text: texto }));
  const modal = el("div", { id: "album-type-modal", class: "admin-modal hidden" },
    el("div", { class: "admin-modal-overlay", onclick: fechar }),
    el("div", { class: "admin-modal-panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "album-type-title" },
      el("div", { class: "admin-modal-header" },
        el("h2", { id: "album-type-title", text: "Que tipo de álbum?" }),
        el("button", { type: "button", class: "admin-modal-close", "aria-label": "Fechar", onclick: fechar }, icone("close"))),
      el("div", { class: "album-type-options" },
        opcao("photo_library", "Álbum Seven", "Fotos e vídeos guardados no servidor do Ministério. Os integrantes enviam pelo site, do computador ou do celular.", () => openSevenModal()),
        opcao("link", "Google Fotos", "Só um link para um álbum que já está no Google Fotos, como antes.", () => openAlbumModal()))));
  document.body.append(modal);
}

// ---------------------------------------------------------------- Álbum Seven

function ensureSevenModal() {
  if ($("#seven-modal")) return;
  const fechar = () => closeModal("#seven-modal");
  const form = el("form", { id: "seven-form", class: "admin-modal-form", onsubmit: onSubmitSeven },
    el("label", {}, el("span", { text: "Nome do álbum" }), el("input", { type: "text", id: "seven-title", maxlength: "200", required: true })),
    el("label", {}, el("span", { text: "Descrição (opcional)" }), el("textarea", { id: "seven-description", maxlength: "1000", rows: "3" })),
    el("label", {}, el("span", { text: "Data do evento (opcional)" }), el("input", { type: "date", id: "seven-date", min: "1990-01-01", max: "2100-12-31" })),
    el("label", { class: "seven-check chave-linha" }, el("input", { type: "checkbox", role: "switch", class: "chave", id: "seven-public" }),
      el("span", { text: "Visível ao público (desligado: só integrantes veem)" })),
    el("div", { class: "admin-modal-actions" },
      el("button", { type: "button", class: "button-outline", onclick: fechar, text: "Cancelar" }),
      el("button", { type: "submit", class: "button-primary", id: "seven-save", text: "Salvar" })));
  const modal = el("div", { id: "seven-modal", class: "admin-modal hidden" },
    el("div", { class: "admin-modal-overlay", onclick: fechar }),
    el("div", { class: "admin-modal-panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "seven-modal-title" },
      el("div", { class: "admin-modal-header" },
        el("h2", { id: "seven-modal-title", text: "Novo Álbum Seven" }),
        el("button", { type: "button", class: "admin-modal-close", "aria-label": "Fechar", onclick: fechar }, icone("close"))),
      form));
  document.body.append(modal);
}

function openSevenModal(item = null) {
  if (!can(item ? "edit" : "create")) return setStatus("Você não tem permissão para esta ação.", true);
  ensureSevenModal();
  sevenEditing = item;
  $("#seven-modal-title").textContent = item ? "Editar Álbum Seven" : "Novo Álbum Seven";
  $("#seven-title").value = item?.titulo || "";
  $("#seven-description").value = item?.descricao || "";
  $("#seven-date").value = item?.dataEvento || "";
  $("#seven-public").checked = item ? item.visivelPublico : false;
  openModal("#seven-modal");
  $("#seven-title").focus();
}

async function onSubmitSeven(event) {
  event.preventDefault();
  const dados = {
    titulo: $("#seven-title").value.trim(),
    descricao: $("#seven-description").value.trim(),
    dataEvento: $("#seven-date").value || null,
    visivelPublico: $("#seven-public").checked
  };
  const botao = $("#seven-save");
  botao.disabled = true;
  try {
    setStatus("Salvando álbum…");
    const album = sevenEditing ? await galeria.atualizarAlbum(sevenEditing.id, dados) : await galeria.criarAlbum(dados);
    await recordAdminActivity({ action: sevenEditing ? "update" : "create", module: "fotos", itemId: album.id, itemName: `Álbum Seven: ${album.titulo}` }).catch(() => {});
    closeModal("#seven-modal");
    await loadSevenAlbums();
    renderList();
    setStatus(sevenEditing ? "Álbum atualizado." : "Álbum criado. Os integrantes já podem enviar fotos e vídeos nele.");
    sevenEditing = null;
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    botao.disabled = false;
  }
}

function buildSevenCard(album) {
  const capa = album.capaUrl
    ? el("img", { src: urlGaleria(album.capaUrl), alt: "", loading: "lazy", class: "seven-admin-cover" })
    : el("div", { class: "seven-admin-cover seven-admin-cover-empty" }, icone("photo_camera"));
  const data = formatarData(album.dataEvento);
  const contagem = `${data ? `${data} · ` : ""}${album.fotos} foto(s) · ${album.videos} vídeo(s)`;
  const details = el("div", { class: "seven-admin-details" },
    el("strong", { text: album.titulo }),
    album.descricao ? el("p", { text: album.descricao }) : null,
    el("p", { class: "seven-admin-meta", text: contagem }));

  const chave = el("input", { type: "checkbox", role: "switch", class: "chave", "aria-label": `Visível ao público: ${album.titulo}` });
  chave.checked = album.visivelPublico;
  chave.disabled = !can("edit");
  const rotulo = el("span", { text: album.visivelPublico ? "Sim" : "Não" });
  const olho = el("span", { class: "seven-switch-icone" }, icone(album.visivelPublico ? "visibility" : "visibility_off"));
  chave.addEventListener("change", async () => {
    chave.disabled = true;
    try {
      const atualizado = await galeria.atualizarAlbum(album.id, { visivelPublico: chave.checked });
      Object.assign(album, atualizado);
      rotulo.textContent = atualizado.visivelPublico ? "Sim" : "Não";
      olho.replaceChildren(icone(atualizado.visivelPublico ? "visibility" : "visibility_off"));
      await recordAdminActivity({ action: "update", module: "fotos", itemId: album.id, itemName: `Álbum Seven: ${album.titulo} (público: ${rotulo.textContent})` }).catch(() => {});
      setStatus(atualizado.visivelPublico ? `“${album.titulo}” agora aparece para todos.` : `“${album.titulo}” agora aparece só para integrantes.`);
    } catch (error) {
      chave.checked = !chave.checked;
      setStatus(error.message, true);
    } finally {
      chave.disabled = !can("edit");
    }
  });
  const visibilidade = el("label", { class: "seven-switch" }, olho, el("span", { text: "Visível ao público:" }), chave, rotulo);

  const actions = el("div", { class: "admin-list-actions" },
    visibilidade,
    el("a", { class: "button-outline", href: albumPageUrl(album.id), target: "_blank", rel: "noopener" }, icone("open_in_new"), "Abrir"),
    can("edit") ? el("button", { type: "button", class: "button-outline", onclick: () => openSevenModal(album) }, icone("edit"), "Editar") : null,
    can("delete") ? el("button", {
      type: "button", class: "button-danger",
      onclick: async (event) => {
        const botao = event.currentTarget;
        const total = album.fotos + album.videos;
        if (!confirm(`Excluir o álbum “${album.titulo}”${total ? ` e as ${total} foto(s)/vídeo(s) dele` : ""}? Isso não pode ser desfeito.`)) return;
        botao.disabled = true;
        try {
          await galeria.excluirAlbum(album.id);
          await recordAdminActivity({ action: "delete", module: "fotos", itemId: album.id, itemName: `Álbum Seven: ${album.titulo}` }).catch(() => {});
          sevenAlbums = sevenAlbums.filter((a) => a.id !== album.id);
          renderList();
          setStatus("Álbum excluído.");
        } catch (error) {
          setStatus(error.message, true);
          botao.disabled = false;
        }
      }
    }, icone("delete"), "Excluir") : null);
  return el("div", { class: "admin-list-card seven-admin-card" }, capa, details, actions);
}

// ---------------------------------------------------------------- lista

function renderList() {
  const box = $("#admin-fotos-list");
  if (!box || !currentAdmin) return;
  const sevenSection = el("section", { class: "admin-fotos-group" }, el("h2", { text: "Álbuns Seven" }));
  if (sevenError) sevenSection.append(el("p", { class: "admin-status error", text: sevenError }));
  else if (!sevenAlbums.length) sevenSection.append(el("p", { text: "Nenhum Álbum Seven ainda. Clique em “Novo álbum” e escolha “Álbum Seven”." }));
  else sevenSection.append(...sevenAlbums.map(buildSevenCard));

  const googleSection = el("section", { class: "admin-fotos-group" }, el("h2", { text: "Álbuns do Google Fotos" }));
  if (!allAlbums.length) googleSection.append(el("p", { text: "Nenhum álbum do Google Fotos cadastrado." }));
  else googleSection.append(...allAlbums.map(buildAlbumCard));

  box.replaceChildren(sevenSection, googleSection);
  setStatus(`${sevenAlbums.length} Álbum(ns) Seven e ${allAlbums.length} do Google Fotos.`);
}

async function loadSevenAlbums() {
  try {
    sevenAlbums = await galeria.listarAlbuns();
    sevenError = "";
  } catch (error) {
    console.error("Erro ao carregar Álbuns Seven:", error);
    sevenAlbums = [];
    sevenError = `Não foi possível carregar os Álbuns Seven: ${error.message}`;
  }
}

async function loadAlbums() {
  const [google] = await Promise.all([listAlbuns(false), loadSevenAlbums()]);
  allAlbums = google;
  renderList();
}

document.addEventListener("DOMContentLoaded", () => {
  ensureAlbumModal();
  comIcone($("#new-album-button"), "add");
  const fecharGoogle = $("#album-modal .admin-modal-close");
  if (fecharGoogle) fecharGoogle.replaceChildren(icone("close"));
  ensureTypeModal();
  ensureSevenModal();
  $("#new-album-button")?.addEventListener("click", () => {
    if (!can("create")) return setStatus("Você não tem permissão para esta ação.", true);
    openModal("#album-type-modal");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    ["#album-type-modal", "#seven-modal"].forEach(closeModal);
    closeAlbumModal();
  });
});

watchAuth(async (user) => {
  if (!user?.uid || !user?.email) return;
  try {
    currentAdmin = await getAdminProfileForUser(user);
    if (!currentAdmin) return;
    $("#new-album-button")?.classList.toggle("hidden", !can("create"));
    if (!hasInitialized) {
      setStatus("Carregando álbuns…");
      await loadAlbums();
      hasInitialized = true;
    } else renderList();
  } catch (error) {
    console.error("Erro ao preparar álbuns:", error);
    setStatus(explainFirebaseError(error), true);
  }
});
