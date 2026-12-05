// Página de um Álbum Seven: grade de miniaturas, visualizador e envio (só integrantes/ADM).
import { galeria, tokenAtual, observarLogin, urlGaleria, formatarDuracao, formatarTamanho, GALERIA_API } from "../services/galeria-service.js";
import { icone, comIcone } from "../icones-galeria.js";

const $ = (s) => document.querySelector(s);
const albumId = new URLSearchParams(location.search).get("id") || "";
const TAMANHO_MAXIMO = 4 * 1024 ** 3;
const PEDACO = 50 * 1024 * 1024; // Cloudflare aceita até 100 MB por requisição
const ENVIOS_SIMULTANEOS = 2;

let eu = null;
let album = null;
let midias = [];
let cursor = null;
let geracao = 0;
let temporizador = null;
let indiceAtual = -1;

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
      status(logado
        ? "Álbum não encontrado. Ele pode ter sido excluído ou estar disponível só para integrantes."
        : "Álbum não encontrado. Se você é integrante, entre com sua conta para ver os álbuns só para integrantes.", true);
      if (!logado) {
        $("#album-status").append(" ", el("button", { type: "button", class: "button-outline", text: "Entrar", onclick: () => document.dispatchEvent(new CustomEvent("seven:public-auth-request")) }));
      }
    } else status(erro.message, true);
    return;
  }
  $("#album-titulo").textContent = album.titulo;
  document.title = `${album.titulo} | Ministério Seven`;
  $("#album-descricao").textContent = album.descricao || "";
  $("#album-enviar").classList.toggle("hidden", !eu.permissoes?.enviar);
  await carregarPagina(minha);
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
  $("#album-mais").classList.toggle("hidden", !cursor);
  if (pendentes) agendarAtualizacao();
}

function itemGrade(m, prontas) {
  if (m.status === "PRONTO") {
    const img = el("img", { src: urlGaleria(m.urls.miniatura), alt: m.tipo === "VIDEO" ? `Vídeo ${m.nome}` : `Foto ${m.nome}`, loading: "lazy", decoding: "async" });
    img.addEventListener("error", () => img.replaceWith(el("span", { class: "album-item-falta" }, icone(m.tipo === "VIDEO" ? "movie" : "broken_image"))), { once: true });
    return el("button", { type: "button", class: `album-item ${m.tipo === "VIDEO" ? "video" : "foto"}`, onclick: () => abrirVisualizador(prontas.indexOf(m)) },
      img,
      m.tipo === "VIDEO" ? el("span", { class: "album-item-play" }, icone("play_circle")) : null,
      m.tipo === "VIDEO" ? el("span", { class: "album-item-selo", text: formatarDuracao(m.duracao) }) : null);
  }
  if (m.status === "FALHOU") {
    return el("div", { class: "album-item falhou", title: m.erro || "" },
      el("span", { class: "album-item-alerta" }, icone("error")),
      el("small", { text: `Não foi possível usar “${m.nome}”.` }),
      eu?.permissoes?.excluir ? el("button", { type: "button", class: "button-outline", onclick: () => excluirMidia(m) }, icone("delete"), "Remover") : null);
  }
  return el("div", { class: "album-item processando" },
    el("span", { class: "girando" }, icone("progress_activity")),
    el("small", { text: m.status === "PROCESSANDO" ? "Preparando…" : "Na fila…" }),
    el("small", { class: "album-item-nome", text: m.nome }));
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
  $("#visualizador-capa").classList.toggle("hidden", !eu?.permissoes?.editar);
  $("#visualizador-excluir").classList.toggle("hidden", !eu?.permissoes?.excluir);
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
  prepararVisualizador();
  prepararEnvio();
  $("#album-mais").addEventListener("click", async (e) => {
    const botao = e.currentTarget;
    e.currentTarget.disabled = true;
    await carregarPagina();
    botao.disabled = false;
  });
  observarLogin(() => carregarTudo());
});
