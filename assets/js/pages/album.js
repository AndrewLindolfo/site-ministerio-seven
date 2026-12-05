// Página de um Álbum Seven: grade de miniaturas, visualizador e envio (só integrantes/ADM).
import { galeria, tokenAtual, observarLogin, urlGaleria, formatarDuracao, formatarTamanho, formatarData, GALERIA_API } from "../services/galeria-service.js";
import { icone, comIcone } from "../icones-galeria.js";
import { abrirFormularioAlbum } from "../galeria-album-form.js";

const $ = (s) => document.querySelector(s);
const albumId = new URLSearchParams(location.search).get("id") || "";
const TAMANHO_MAXIMO = 4 * 1024 ** 3;
const PEDACO = 50 * 1024 * 1024; // Cloudflare aceita até 100 MB por requisição
const ENVIOS_SIMULTANEOS = 2;
const LIMITE_ZIP = 500;

let eu = null;
let album = null;
let midias = [];
let cursor = null;
let geracao = 0;
let temporizador = null;
let indiceAtual = -1;
const selecao = new Set();   // ids marcados
let selecionando = false;
let ultimoMarcado = -1;      // para Shift+clique
let baixandoAgora = false;   // não avisar "sair da página" quando o download começa

function el(tag, props = {}, ...filhos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...filhos.filter(Boolean));
  return n;
}

function status(texto, erro = false) {
  const s = $("#album-status");
  s.replaceChildren(texto);
  s.classList.toggle("erro", erro);
}

// ------------------------------------------------------------------ carregamento

async function carregarTudo() {
  const minha = ++geracao;
  clearTimeout(temporizador);
  midias = []; cursor = null;
  $("#album-grade").replaceChildren();
  $("#album-mais").classList.add("hidden");
  status("Carregando…");
  if (!albumId) return status("Álbum não informado.", true);
  try {
    const [r1, r2] = await Promise.all([galeria.eu(), galeria.obterAlbum(albumId)]);
    if (minha !== geracao) return;
    eu = r1; album = r2;
  } catch (erro) {
    if (minha !== geracao) return;
    $("#album-enviar").classList.add("hidden");
    if (erro.status === 404) {
      const logado = Boolean(await tokenAtual().catch(() => null));
      if (logado) status("Álbum não encontrado. Ele pode ter sido excluído ou estar disponível só para integrantes.", true);
      else {
        // link compartilhado de um álbum oculto (ou que não existe mais): explica e oferece o login
        const entrar = el("button", { type: "button", class: "button-primary", onclick: () => document.dispatchEvent(new CustomEvent("seven:public-auth-request")) });
        comIcone(entrar, "lock", "Entrar");
        $("#album-status").replaceChildren(el("div", { class: "album-restrito" },
          icone("lock"),
          el("strong", { text: "Este álbum é só para integrantes" }),
          el("p", { text: "Ele não está aberto ao público (ou não existe mais). Se você é integrante do Ministério Seven, entre com sua conta para ver as fotos e vídeos." }),
          entrar));
        $("#album-status").classList.remove("erro");
      }
    } else status(erro.message, true);
    return;
  }
  mostrarCabecalho();
  $("#album-enviar").classList.toggle("hidden", !eu.permissoes?.enviar);
  $("#album-compartilhar").classList.remove("hidden");
  await carregarPagina(minha);
}

/** Permissões vindas do servidor (/eu). Servidor antigo: publicar = editar, excluir fotos = excluir. */
const pode = {
  editar: () => eu?.permissoes?.editar === true,
  excluirAlbum: () => eu?.permissoes?.excluir === true,
  publicar: () => (eu?.permissoes?.publicar ?? eu?.permissoes?.editar) === true,
  excluirMidia: () => (eu?.permissoes?.excluirMidia ?? eu?.permissoes?.excluir) === true,
  capa: () => (eu?.permissoes?.capa ?? eu?.permissoes?.editar) === true
};

function mostrarCabecalho() {
  $("#album-titulo").textContent = album.titulo;
  document.title = `${album.titulo} | Ministério Seven`;
  $("#album-descricao").textContent = album.descricao || "";
  const data = formatarData(album.dataEvento);
  comIcone($("#album-data"), "calendar_month", data);
  $("#album-data").classList.toggle("hidden", !data);
  // gerenciar: cada controle só aparece para quem tem a permissão
  $("#album-publico").checked = album.visivelPublico === true;
  $("#album-publico-texto").textContent = album.visivelPublico ? "Visível ao público" : "Oculto (só integrantes)";
  $("#album-publico-linha").classList.toggle("hidden", !pode.publicar());
  $("#album-editar").classList.toggle("hidden", !pode.editar());
  $("#album-excluir").classList.toggle("hidden", !pode.excluirAlbum());
  $("#album-gerenciar").classList.toggle("hidden", !(pode.publicar() || pode.editar() || pode.excluirAlbum()));
}

async function mudarVisibilidade(e) {
  const chave = e.currentTarget;
  chave.disabled = true;
  try {
    album = await galeria.atualizarAlbum(albumId, { visivelPublico: chave.checked });
    mostrarCabecalho();
    aviso(album.visivelPublico ? "Pronto: o álbum agora aparece para todos." : "Pronto: o álbum agora aparece só para integrantes.");
  } catch (erro) {
    chave.checked = !chave.checked;
    aviso(erro.message, true);
  } finally {
    chave.disabled = false;
  }
}

async function editarAlbum() {
  const salvo = await abrirFormularioAlbum({ album });
  if (!salvo) return;
  album = salvo;
  mostrarCabecalho();
  aviso("Álbum atualizado.");
}

async function excluirAlbum() {
  const total = (album.fotos || 0) + (album.videos || 0);
  if (!confirm(`Excluir o álbum “${album.titulo}”${total ? ` e as ${total} foto(s)/vídeo(s) dele` : ""}? Isso não pode ser desfeito.`)) return;
  const botao = $("#album-excluir");
  botao.disabled = true;
  try {
    await galeria.excluirAlbum(albumId);
    location.href = "fotos.html";
  } catch (erro) {
    aviso(erro.message, true);
    botao.disabled = false;
  }
}

function prepararGerenciar() {
  $("#album-publico").addEventListener("change", mudarVisibilidade);
  $("#album-editar").addEventListener("click", editarAlbum);
  $("#album-excluir").addEventListener("click", excluirAlbum);
}

async function carregarPagina(minha = geracao) {
  try {
    const r = await galeria.listarMidias(albumId, cursor);
    if (minha !== geracao) return;
    midias.push(...r.midias);
    cursor = r.proximoCursor;
    renderizar();
  } catch (erro) {
    if (minha === geracao) status(erro.message, true);
  }
}

/** Atualiza as mídias já carregadas (para ver "processando" virar foto). */
async function atualizar() {
  const minha = geracao;
  try {
    const r = await galeria.listarMidias(albumId, "", Math.min(200, Math.max(60, midias.length)));
    if (minha !== geracao) return;
    if (midias.length <= 200) {
      // recarregou tudo o que estava na tela: troca pela versão nova
      midias = r.midias;
      cursor = r.proximoCursor;
    } else {
      // lista longa: atualiza as que já existem e põe as novas no topo
      const novas = new Map(r.midias.map((m) => [m.id, m]));
      const conhecidas = new Set(midias.map((m) => m.id));
      midias = midias.map((m) => novas.get(m.id) || m);
      midias.unshift(...r.midias.filter((m) => !conhecidas.has(m.id)));
    }
    renderizar();
  } catch { agendarAtualizacao(10_000); }
}

function agendarAtualizacao(ms = 5000) {
  clearTimeout(temporizador);
  temporizador = setTimeout(atualizar, ms);
}

// ------------------------------------------------------------------ grade

function renderizar() {
  const prontas = midias.filter((m) => m.status === "PRONTO");
  const fotos = prontas.filter((m) => m.tipo === "FOTO").length;
  const videos = prontas.length - fotos;
  const pendentes = midias.filter((m) => m.status === "RECEBIDO" || m.status === "PROCESSANDO").length;

  const partes = [];
  if (fotos) partes.push(`${fotos} foto${fotos > 1 ? "s" : ""}`);
  if (videos) partes.push(`${videos} vídeo${videos > 1 ? "s" : ""}`);
  if (cursor) partes.push("e mais");
  $("#album-resumo").textContent = partes.join(" · ");

  if (!midias.length) {
    status(eu?.permissoes?.enviar ? "Este álbum ainda está vazio. Clique em “Enviar fotos e vídeos” para começar." : "Este álbum ainda não tem fotos nem vídeos.");
  } else if (pendentes) {
    status(`${pendentes} arquivo(s) sendo preparado(s). Vídeos podem levar alguns minutos.`);
  } else status("");

  const grade = $("#album-grade");
  grade.replaceChildren(...midias.map((m) => itemGrade(m, prontas)));
  justificar();
  $("#album-mais").classList.toggle("hidden", !cursor);
  $("#album-selecionar").classList.toggle("hidden", !prontas.length);
  $("#album-baixar-tudo").classList.toggle("hidden", !prontas.length);
  for (const id of [...selecao]) if (!prontas.some((m) => m.id === id)) selecao.delete(id);
  atualizarSelecao();
  if (pendentes) agendarAtualizacao();
}

/** Largura/altura da mídia, limitada para panoramas e fotos muito compridas não dominarem a linha. */
function proporcao(m) {
  const r = Number(m?.largura) / Number(m?.altura);
  if (!Number.isFinite(r) || r <= 0) return 1;
  return Math.round(Math.min(2.4, Math.max(0.5, r)) * 1000) / 1000;
}

/**
 * Grade "justificada" (como no Google Fotos): junta itens numa linha até a altura dela chegar
 * perto da altura alvo (--altura-linha do CSS) e dá a cada item a largura do seu formato.
 * Sem JS, o CSS (flex) já mostra uma versão aproximada e reserva o espaço.
 */
function justificar() {
  const grade = $("#album-grade");
  const largura = Math.floor(grade.getBoundingClientRect().width) - 1;
  if (largura <= 0) return;
  const estilo = getComputedStyle(grade);
  const alvo = parseFloat(estilo.getPropertyValue("--altura-linha")) || 170;
  const espaco = parseFloat(estilo.columnGap) || 0;
  const alturaDe = (soma, n) => (largura - espaco * (n - 1)) / soma;
  const aplicar = (linha, altura) => {
    for (const [item, r] of linha) {
      item.style.flex = "0 0 auto";
      item.style.width = `${Math.floor(r * altura * 100) / 100}px`;
      item.style.height = `${Math.floor(altura * 100) / 100}px`;
    }
  };
  let linha = [], soma = 0;
  for (const item of grade.querySelectorAll(":scope > .album-item")) {
    const r = parseFloat(item.style.getPropertyValue("--r")) || 1;
    const antes = linha.length ? alturaDe(soma, linha.length) : Infinity;
    const depois = alturaDe(soma + r, linha.length + 1);
    if (depois > alvo) { linha.push([item, r]); soma += r; continue; }
    // passou do ponto: fecha a linha com ou sem este item, o que ficar mais perto da altura alvo
    if (linha.length && antes - alvo < alvo - depois) { aplicar(linha, antes); linha = [[item, r]]; soma = r; }
    else { linha.push([item, r]); aplicar(linha, depois); linha = []; soma = 0; }
  }
  if (linha.length) aplicar(linha, Math.min(alvo, alturaDe(soma, linha.length))); // última linha: não estica
}

let larguraGrade = 0;
function observarGrade() {
  new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width);
    if (w !== larguraGrade) { larguraGrade = w; justificar(); }
  }).observe($("#album-grade"));
}

function itemGrade(m, prontas) {
  if (m.status === "PRONTO") {
    const img = el("img", { src: urlGaleria(m.urls.miniatura), alt: m.tipo === "VIDEO" ? `Vídeo ${m.nome}` : `Foto ${m.nome}`, loading: "lazy", decoding: "async" });
    img.addEventListener("error", () => img.replaceWith(el("span", { class: "album-item-falta" }, icone(m.tipo === "VIDEO" ? "movie" : "broken_image"))), { once: true });
    img.draggable = false;
    const marcado = selecao.has(m.id);
    const abrir = el("button", { type: "button", class: "album-item-abrir", "aria-label": m.tipo === "VIDEO" ? `Assistir ${m.nome}` : `Abrir ${m.nome}` },
      img,
      m.tipo === "VIDEO" ? el("span", { class: "album-item-play" }, icone("play_circle")) : null,
      m.tipo === "VIDEO" ? el("span", { class: "album-item-selo", text: formatarDuracao(m.duracao) }) : null);
    const marca = el("button", { type: "button", class: "album-item-marca", "aria-pressed": String(marcado), "aria-label": `Selecionar ${m.nome}`, title: "Selecionar" },
      icone(marcado ? "check_circle_cheio" : "radio_button_unchecked"));
    const item = el("div", { class: `album-item ${m.tipo === "VIDEO" ? "video" : "foto"}${marcado ? " marcado" : ""}`, "data-id": m.id, style: `--r:${proporcao(m)}` }, abrir, marca);
    prepararToque(item, m);
    abrir.addEventListener("click", (e) => {
      if (acabouDeSegurar(item)) return;
      if (selecionando) alternar(m, e.shiftKey);
      else abrirVisualizador(prontas.indexOf(m));
    });
    marca.addEventListener("click", (e) => {
      if (acabouDeSegurar(item)) return;
      alternar(m, e.shiftKey);
    });
    return item;
  }
  if (m.status === "FALHOU") {
    return el("div", { class: "album-item falhou", title: m.erro || "" },
      el("span", { class: "album-item-alerta" }, icone("error")),
      el("small", { text: `Não foi possível usar “${m.nome}”.` }),
      pode.excluirMidia() ? el("button", { type: "button", class: "button-outline", onclick: () => excluirMidia(m) }, icone("delete"), "Remover") : null);
  }
  return el("div", { class: "album-item processando" },
    el("span", { class: "girando" }, icone("progress_activity")),
    el("small", { text: m.status === "PROCESSANDO" ? "Preparando…" : "Na fila…" }),
    el("small", { class: "album-item-nome", text: m.nome }));
}

// ------------------------------------------------------------------ seleção e download de vários

/** O clique que vem logo depois de um toque longo não deve desmarcar nem abrir a foto. */
function acabouDeSegurar(item) {
  const t = Number(item.dataset.soltou || 0);
  delete item.dataset.soltou;
  return Date.now() - t < 600;
}

/** Toque longo (celular) entra no modo de seleção e marca o item. */
function prepararToque(item, m) {
  let timer = null, x = 0, y = 0, segurou = false;
  const cancelar = () => { clearTimeout(timer); timer = null; };
  item.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    x = e.clientX; y = e.clientY;
    segurou = false;
    cancelar();
    timer = setTimeout(() => {
      timer = null;
      segurou = true;
      navigator.vibrate?.(30);
      if (!selecao.has(m.id)) alternar(m);
      else entrarSelecao();
    }, 500);
  });
  item.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) cancelar(); });
  item.addEventListener("pointerup", () => { cancelar(); if (segurou) item.dataset.soltou = String(Date.now()); segurou = false; });
  ["pointercancel", "pointerleave"].forEach((t) => item.addEventListener(t, () => { cancelar(); segurou = false; }));
  item.addEventListener("contextmenu", (e) => e.preventDefault());
}

function entrarSelecao() {
  if (selecionando) return;
  selecionando = true;
  atualizarSelecao();
}

function sairSelecao() {
  selecionando = false;
  selecao.clear();
  ultimoMarcado = -1;
  atualizarSelecao();
}

function alternar(m, intervalo = false) {
  const prontas = listaProntas();
  const i = prontas.indexOf(m);
  if (intervalo && ultimoMarcado >= 0 && i >= 0) {
    const [a, b] = [Math.min(ultimoMarcado, i), Math.max(ultimoMarcado, i)];
    for (let k = a; k <= b; k++) selecao.add(prontas[k].id);
  } else if (selecao.has(m.id)) selecao.delete(m.id);
  else selecao.add(m.id);
  ultimoMarcado = i;
  selecionando = true;
  atualizarSelecao();
}

/** Repinta marcações e a barra sem refazer a grade. */
function atualizarSelecao() {
  const n = selecao.size;
  $("#album-grade").classList.toggle("selecionando", selecionando);
  document.body.classList.toggle("selecao-ativa", selecionando);
  $("#selecao-barra").classList.toggle("hidden", !selecionando);
  $("#selecao-contagem").textContent = n ? `${n} selecionado${n > 1 ? "s" : ""}` : "Toque nas fotos para selecionar";
  $("#selecao-baixar").disabled = !n;
  $("#selecao-excluir").disabled = !n;
  $("#selecao-excluir").classList.toggle("hidden", !pode.excluirMidia());
  const total = listaProntas().length;
  const tudo = n > 0 && n >= total && !cursor;
  comIcone($("#selecao-tudo"), tudo ? "radio_button_unchecked" : "done_all", tudo ? "Limpar" : "Selecionar tudo");
  comIcone($("#album-selecionar"), selecionando ? "close" : "check_box", selecionando ? "Cancelar seleção" : "Selecionar");
  for (const item of document.querySelectorAll("#album-grade .album-item[data-id]")) {
    const marcado = selecao.has(item.dataset.id);
    if (item.classList.contains("marcado") === marcado) continue;
    item.classList.toggle("marcado", marcado);
    const marca = item.querySelector(".album-item-marca");
    marca.setAttribute("aria-pressed", String(marcado));
    marca.replaceChildren(icone(marcado ? "check_circle_cheio" : "radio_button_unchecked"));
  }
}

async function selecionarTudo() {
  if (selecao.size && selecao.size >= listaProntas().length && !cursor) { selecao.clear(); ultimoMarcado = -1; return atualizarSelecao(); }
  const botao = $("#selecao-tudo");
  botao.disabled = true;
  try {
    // traz as páginas que faltam (até o limite de um zip)
    while (cursor && listaProntas().length < LIMITE_ZIP) await carregarPagina();
    for (const m of listaProntas()) selecao.add(m.id);
    atualizarSelecao();
  } finally { botao.disabled = false; }
}

function aviso(texto, erro = false) {
  const a = $("#album-aviso");
  a.textContent = texto;
  a.classList.toggle("erro", erro);
  a.classList.toggle("hidden", !texto);
  clearTimeout(aviso.t);
  if (texto) aviso.t = setTimeout(() => a.classList.add("hidden"), erro ? 12000 : 8000);
}

/** Pede o zip ao servidor e começa o download. ids = null baixa o álbum inteiro. */
async function baixarZip(ids, botao) {
  if (ids && ids.length > LIMITE_ZIP) return aviso(`Selecione no máximo ${LIMITE_ZIP} arquivos por vez.`, true);
  botao.disabled = true;
  aviso("Preparando o download…");
  try {
    const r = await galeria.pedirZip(albumId, ids);
    baixandoAgora = true;
    const a = el("a", { href: urlGaleria(r.url), download: "" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => { baixandoAgora = false; }, 2000);
    aviso(`Baixando ${r.arquivos} arquivo${r.arquivos > 1 ? "s" : ""} (${formatarTamanho(r.tamanho)}) em um arquivo .zip.`);
  } catch (erro) {
    aviso(erro.message, true);
  } finally {
    botao.disabled = ids ? !selecao.size : false;
  }
}

async function excluirSelecionados() {
  const ids = [...selecao];
  if (!ids.length) return;
  if (!confirm(`Excluir ${ids.length} foto(s)/vídeo(s) deste álbum? Isso não pode ser desfeito.`)) return;
  const botao = $("#selecao-excluir");
  botao.disabled = true;
  let feitos = 0;
  const falhas = [];
  for (const id of ids) {
    try {
      await galeria.excluirMidia(id);
      feitos++;
      selecao.delete(id);
      midias = midias.filter((x) => x.id !== id);
      $("#selecao-contagem").textContent = `Excluindo… ${feitos} de ${ids.length}`;
    } catch (erro) { falhas.push(erro.message); }
  }
  renderizar();
  if (falhas.length) aviso(`${falhas.length} não puderam ser excluídos: ${falhas[0]}`, true);
  else { aviso(`${feitos} excluído(s).`); sairSelecao(); }
}

// ------------------------------------------------------------------ compartilhar

/** Link público do álbum (sempre o domínio do site, mesmo testando em outro endereço). */
function linkAlbum() {
  return `https://ministerioseven.site/album?id=${encodeURIComponent(albumId)}`;
}

/** Celular: menu de compartilhar do aparelho (WhatsApp etc.). Computador: copia o link. */
async function compartilhar() {
  if (!album) return;
  const url = linkAlbum();
  const oculto = !album.visivelPublico;
  const soIntegrantes = "Este álbum só abre para integrantes logados.";
  const dados = { title: album.titulo, text: `${album.titulo} — fotos e vídeos do Ministério Seven`, url };
  const celular = matchMedia("(pointer: coarse)").matches;
  if (celular && navigator.share && (!navigator.canShare || navigator.canShare(dados))) {
    if (oculto) aviso(soIntegrantes);
    try { await navigator.share(dados); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    aviso(`Link copiado.${oculto ? ` ${soIntegrantes}` : ""}`);
  } catch {
    window.prompt(`Copie o link do álbum:${oculto ? ` (${soIntegrantes})` : ""}`, url);
  }
}

function prepararSelecao() {
  $("#album-compartilhar").addEventListener("click", compartilhar);
  $("#album-selecionar").addEventListener("click", () => (selecionando ? sairSelecao() : entrarSelecao()));
  $("#album-baixar-tudo").addEventListener("click", (e) => baixarZip(null, e.currentTarget));
  $("#selecao-sair").addEventListener("click", sairSelecao);
  $("#selecao-tudo").addEventListener("click", selecionarTudo);
  $("#selecao-baixar").addEventListener("click", (e) => baixarZip([...selecao], e.currentTarget));
  $("#selecao-excluir").addEventListener("click", excluirSelecionados);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && selecionando && $("#visualizador").classList.contains("hidden")) sairSelecao();
  });
}

// ------------------------------------------------------------------ visualizador

function listaProntas() {
  return midias.filter((m) => m.status === "PRONTO");
}

function abrirVisualizador(i) {
  const lista = listaProntas();
  if (i < 0 || i >= lista.length) return;
  indiceAtual = i;
  const m = lista[i];
  const palco = $("#visualizador-palco");
  palco.querySelector("video")?.pause();
  const midia = m.tipo === "VIDEO"
    ? el("video", { src: urlGaleria(m.urls.arquivo), controls: true, playsinline: true, autoplay: true, preload: "metadata", poster: urlGaleria(m.urls.miniatura) })
    : el("img", { src: urlGaleria(m.urls.arquivo), alt: m.nome });
  palco.replaceChildren(midia);
  $("#visualizador-nome").textContent = `${m.nome} · ${i + 1} de ${lista.length}${cursor ? "+" : ""}`;
  $("#visualizador-baixar").href = urlGaleria(m.urls.download);
  $("#visualizador-baixar").setAttribute("download", m.nome);
  $("#visualizador-capa").classList.toggle("hidden", !pode.capa());
  $("#visualizador-excluir").classList.toggle("hidden", !pode.excluirMidia());
  $("#visualizador-anterior").disabled = i === 0;
  $("#visualizador-proxima").disabled = i === lista.length - 1 && !cursor;
  const v = $("#visualizador");
  if (v.classList.contains("hidden")) {
    v.classList.remove("hidden");
    document.body.classList.add("visualizador-aberto");
    $("#visualizador-fechar").focus();
  }
}

function fecharVisualizador() {
  $("#visualizador-palco").querySelector("video")?.pause();
  $("#visualizador-palco").replaceChildren();
  $("#visualizador").classList.add("hidden");
  document.body.classList.remove("visualizador-aberto");
  indiceAtual = -1;
}

async function mover(delta) {
  if (indiceAtual < 0) return;
  const alvo = indiceAtual + delta;
  if (alvo >= listaProntas().length && cursor) {
    await carregarPagina();
  }
  abrirVisualizador(Math.max(0, Math.min(alvo, listaProntas().length - 1)));
}

async function excluirMidia(m) {
  if (!confirm(`Excluir “${m.nome}” deste álbum? Isso não pode ser desfeito.`)) return;
  try {
    await galeria.excluirMidia(m.id);
    midias = midias.filter((x) => x.id !== m.id);
    renderizar();
    return true;
  } catch (erro) {
    alert(erro.message);
    return false;
  }
}

function prepararVisualizador() {
  $("#visualizador-fechar").addEventListener("click", fecharVisualizador);
  $("#visualizador-anterior").addEventListener("click", () => mover(-1));
  $("#visualizador-proxima").addEventListener("click", () => mover(1));
  $("#visualizador-palco").addEventListener("click", (e) => { if (e.target.id === "visualizador-palco") fecharVisualizador(); });
  $("#visualizador-excluir").addEventListener("click", async () => {
    const m = listaProntas()[indiceAtual];
    if (!m) return;
    const i = indiceAtual;
    if (await excluirMidia(m)) {
      const lista = listaProntas();
      if (!lista.length) fecharVisualizador(); else abrirVisualizador(Math.min(i, lista.length - 1));
    }
  });
  $("#visualizador-capa").addEventListener("click", async () => {
    const m = listaProntas()[indiceAtual];
    if (!m) return;
    try {
      album = await galeria.atualizarAlbum(albumId, { capaMidiaId: m.id });
      alert("Capa do álbum atualizada.");
    } catch (erro) { alert(erro.message); }
  });
  document.addEventListener("keydown", (e) => {
    if ($("#visualizador").classList.contains("hidden")) return;
    if (e.key === "Escape") fecharVisualizador();
    else if (e.key === "ArrowLeft") mover(-1);
    else if (e.key === "ArrowRight") mover(1);
  });
  let inicioX = null;
  const palco = $("#visualizador-palco");
  palco.addEventListener("touchstart", (e) => { inicioX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  palco.addEventListener("touchend", (e) => {
    if (inicioX === null || e.target.tagName === "VIDEO") return;
    const dx = e.changedTouches[0].clientX - inicioX;
    if (Math.abs(dx) > 50) mover(dx < 0 ? 1 : -1);
    inicioX = null;
  });
}

// ------------------------------------------------------------------ envio (tus)

const envios = [];

function mensagemErroEnvio(erro) {
  const corpo = erro?.originalResponse?.getBody?.() || "";
  const codigo = erro?.originalResponse?.getStatus?.() || 0;
  if (corpo && codigo >= 400 && codigo < 500 && corpo.length < 200) return corpo;
  if (codigo === 413) return "Arquivo grande demais (máximo 4 GB).";
  if (!navigator.onLine) return "Sem internet. Vai continuar quando a conexão voltar.";
  return "Falha no envio. Tente “Continuar”.";
}

function atualizarPainel() {
  const ativos = envios.filter((e) => ["fila", "enviando"].includes(e.estado)).length;
  const concluidos = envios.filter((e) => e.estado === "concluido").length;
  $("#envios").classList.toggle("hidden", !envios.length);
  $("#envios-titulo").textContent = ativos
    ? `Enviando ${ativos} arquivo(s)… (${concluidos} concluído(s))`
    : `${concluidos} de ${envios.length} enviado(s)`;
  $("#envios-limpar").classList.toggle("hidden", !envios.some((e) => e.invalido || ["concluido", "cancelado"].includes(e.estado)));
}

function desenharEnvio(env) {
  const pct = env.total ? Math.floor((env.enviado / env.total) * 100) : 0;
  env.barra.style.width = `${pct}%`;
  env.barra.parentElement.setAttribute("aria-valuenow", String(pct));
  const textos = {
    fila: "Aguardando…",
    enviando: `${pct}% · ${formatarTamanho(env.enviado)} de ${formatarTamanho(env.total)}`,
    pausado: `Pausado em ${pct}%`,
    concluido: "Enviado — preparando para aparecer no álbum",
    erro: env.erro || "Erro",
    cancelado: "Cancelado"
  };
  env.texto.textContent = textos[env.estado];
  env.li.dataset.estado = env.estado;
  const ativo = env.estado === "enviando" || env.estado === "fila";
  comIcone(env.botaoPausa, ativo ? "pause" : "play_arrow", ativo ? "Pausar" : "Continuar");
  comIcone(env.icone, { concluido: "check_circle", erro: "error", cancelado: "cancel" }[env.estado] || "cloud_upload", "");
  env.botaoPausa.classList.toggle("hidden", env.invalido || ["concluido", "cancelado"].includes(env.estado));
  env.botaoCancelar.classList.toggle("hidden", env.invalido || ["concluido", "cancelado"].includes(env.estado));
  atualizarPainel();
}

function proximoDaFila() {
  for (const env of envios) {
    if (envios.filter((e) => e.estado === "enviando").length >= ENVIOS_SIMULTANEOS) break;
    if (env.estado === "fila") iniciarEnvio(env);
  }
}

async function iniciarEnvio(env) {
  env.estado = "enviando";
  desenharEnvio(env);
  if (!env.upload) {
    env.upload = new window.tus.Upload(env.arquivo, {
      endpoint: `${GALERIA_API}/uploads`,
      chunkSize: PEDACO,
      retryDelays: [0, 2000, 5000, 10000, 20000, 30000, 60000],
      removeFingerprintOnSuccess: true,
      metadata: { albumId, filename: env.arquivo.name, filetype: env.arquivo.type || "application/octet-stream" },
      async onBeforeRequest(req) {
        const token = await tokenAtual();
        if (token) req.setHeader("Authorization", `Bearer ${token}`);
      },
      onShouldRetry(erro) {
        const codigo = erro?.originalResponse?.getStatus?.() || 0;
        return !(codigo >= 400 && codigo < 500 && ![408, 409, 423, 429].includes(codigo));
      },
      onProgress(enviado, total) {
        env.enviado = enviado; env.total = total;
        desenharEnvio(env);
      },
      onSuccess() {
        env.estado = "concluido";
        env.enviado = env.total;
        desenharEnvio(env);
        agendarAtualizacao(1500);
        proximoDaFila();
      },
      onError(erro) {
        env.estado = "erro";
        env.erro = mensagemErroEnvio(erro);
        desenharEnvio(env);
        proximoDaFila();
      }
    });
    try {
      const anteriores = await env.upload.findPreviousUploads();
      if (anteriores.length) env.upload.resumeFromPreviousUpload(anteriores[0]);
    } catch { /* sem histórico, começa do zero */ }
  }
  env.upload.start();
}

function adicionarArquivos(lista) {
  for (const arquivo of lista) {
    const ehMidia = /^(image|video)\//.test(arquivo.type) || /\.(heic|heif|mov|mp4|m4v|3gp|mkv|avi|webm)$/i.test(arquivo.name);
    const barra = el("span", { class: "envio-barra-preenchida" });
    const texto = el("small", { class: "envio-texto" });
    const env = { arquivo, estado: "fila", enviado: 0, total: arquivo.size, barra, texto };
    env.botaoPausa = el("button", {
      type: "button", class: "button-outline",
      onclick: () => {
        if (env.estado === "enviando") { env.upload?.abort(); env.estado = "pausado"; desenharEnvio(env); proximoDaFila(); }
        else if (env.estado === "fila") { env.estado = "pausado"; desenharEnvio(env); }
        else { env.estado = "fila"; desenharEnvio(env); proximoDaFila(); }
      }
    });
    env.botaoCancelar = el("button", {
      type: "button", class: "button-outline", "aria-label": `Cancelar envio de ${arquivo.name}`,
      onclick: async () => {
        if (!confirm(`Cancelar o envio de “${arquivo.name}”?`)) return;
        env.estado = "cancelado"; desenharEnvio(env);
        try { await env.upload?.abort(true); } catch { /* já não existe no servidor */ }
        proximoDaFila();
      }
    }, icone("close"), "Cancelar");
    env.icone = el("span", { class: "envio-icone" });
    env.li = el("li", { class: "envio" },
      el("div", { class: "envio-linha" }, env.icone, el("strong", { class: "envio-nome", text: arquivo.name }), el("span", { class: "envio-botoes" }, env.botaoPausa, env.botaoCancelar)),
      el("div", { class: "envio-barra", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, barra),
      texto);
    if (!ehMidia) env.erro = "Envie apenas fotos ou vídeos.";
    else if (arquivo.size > TAMANHO_MAXIMO) env.erro = "Arquivo maior que 4 GB.";
    else if (!arquivo.size) env.erro = "Arquivo vazio.";
    if (env.erro) { env.estado = "erro"; env.invalido = true; }
    envios.push(env);
    $("#envios-lista").append(env.li);
    desenharEnvio(env);
  }
  proximoDaFila();
}

function prepararEnvio() {
  const input = $("#album-arquivos");
  $("#album-enviar").addEventListener("click", () => {
    if (!window.tus?.isSupported) return alert("Este navegador não permite enviar arquivos. Atualize o navegador.");
    input.click();
  });
  input.addEventListener("change", () => {
    if (input.files?.length) adicionarArquivos([...input.files]);
    input.value = "";
  });
  $("#envios-limpar").addEventListener("click", () => {
    for (const env of envios.filter((e) => e.invalido || ["concluido", "cancelado"].includes(e.estado))) {
      env.li.remove();
      envios.splice(envios.indexOf(env), 1);
    }
    atualizarPainel();
  });
  window.addEventListener("beforeunload", (e) => {
    if (baixandoAgora) return;
    if (envios.some((x) => x.estado === "enviando" || x.estado === "fila")) { e.preventDefault(); e.returnValue = ""; }
  });
  window.addEventListener("online", () => {
    for (const env of envios.filter((x) => x.estado === "erro" && x.upload && !x.invalido)) { env.estado = "fila"; desenharEnvio(env); }
    proximoDaFila();
  });
}

// ------------------------------------------------------------------ início

function colocarIcones() {
  comIcone($(".album-voltar"), "arrow_back");
  comIcone($("#album-enviar"), "add_photo_alternate");
  comIcone($("#album-compartilhar"), "share");
  comIcone($("#album-editar"), "edit");
  comIcone($("#album-excluir"), "delete");
  comIcone($("#album-selecionar"), "check_box");
  comIcone($("#album-baixar-tudo"), "folder_zip");
  comIcone($("#selecao-sair"), "close");
  comIcone($("#selecao-baixar"), "download");
  comIcone($("#selecao-excluir"), "delete");
  comIcone($("#envios-limpar"), "check_circle");
  comIcone($("#album-mais"), "add");
  comIcone($("#visualizador-baixar"), "download");
  comIcone($("#visualizador-capa"), "star");
  comIcone($("#visualizador-excluir"), "delete");
  comIcone($("#visualizador-fechar"), "close");
  comIcone($("#visualizador-anterior"), "chevron_left");
  comIcone($("#visualizador-proxima"), "chevron_right");
}

document.addEventListener("DOMContentLoaded", () => {
  colocarIcones();
  prepararSelecao();
  prepararGerenciar();
  prepararVisualizador();
  prepararEnvio();
  observarGrade();
  $("#album-mais").addEventListener("click", async (e) => {
    const botao = e.currentTarget;
    e.currentTarget.disabled = true;
    await carregarPagina();
    botao.disabled = false;
  });
  observarLogin(() => carregarTudo());
});
