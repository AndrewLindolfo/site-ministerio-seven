// Janela de criar/editar Álbum Seven nas páginas públicas (para integrantes com permissão).
import { galeria } from "./services/galeria-service.js";
import { icone } from "./icones-galeria.js";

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

/**
 * Abre a janela. album = null cria um novo; senão edita nome/descrição/data.
 * podePublicar: mostra a chave "Visível ao público" (só ao criar; ao editar, a chave fica na página do álbum).
 * Devolve o álbum salvo, ou null se a pessoa cancelar.
 */
export function abrirFormularioAlbum({ album = null, podePublicar = false } = {}) {
  return new Promise((resolver) => {
    const titulo = el("input", { type: "text", maxlength: "200", required: true, value: album?.titulo || "" });
    const descricao = el("textarea", { maxlength: "1000", rows: "3" });
    descricao.value = album?.descricao || "";
    const data = el("input", { type: "date", min: "1990-01-01", max: "2100-12-31", value: album?.dataEvento || "" });
    const publico = el("input", { type: "checkbox", role: "switch", class: "chave" });
    const erro = el("p", { class: "galeria-dialogo-erro hidden", role: "alert" });
    const salvar = el("button", { type: "submit", class: "button-primary", text: album ? "Salvar" : "Criar álbum" });
    let resultado = null;

    const dialogo = el("dialog", { class: "galeria-dialogo", "aria-labelledby": "galeria-dialogo-titulo" },
      el("form", { method: "dialog", onsubmit: enviar },
        el("div", { class: "galeria-dialogo-topo" },
          el("h2", { id: "galeria-dialogo-titulo", text: album ? "Editar álbum" : "Novo álbum" }),
          el("button", { type: "button", class: "galeria-dialogo-fechar", "aria-label": "Fechar", onclick: () => dialogo.close() }, icone("close"))),
        el("label", { class: "campo" }, el("span", { text: "Nome do álbum" }), titulo),
        el("label", { class: "campo" }, el("span", { text: "Descrição (opcional)" }), descricao),
        el("label", { class: "campo" }, el("span", { text: "Data do evento (opcional)" }), data),
        !album && podePublicar ? el("label", { class: "chave-linha" }, publico, el("span", { text: "Visível ao público" })) : null,
        !album ? el("p", { class: "dica", text: podePublicar ? "Desligado: só integrantes veem o álbum." : "O álbum começa visível só para integrantes. Um ADM pode publicá-lo depois." }) : null,
        erro,
        el("div", { class: "galeria-dialogo-acoes" },
          el("button", { type: "button", class: "button-outline", text: "Cancelar", onclick: () => dialogo.close() }),
          salvar)));

    async function enviar(e) {
      e.preventDefault();
      const dados = { titulo: titulo.value.trim(), descricao: descricao.value.trim(), dataEvento: data.value || null };
      if (!dados.titulo) { titulo.focus(); return; }
      if (!album && podePublicar) dados.visivelPublico = publico.checked;
      salvar.disabled = true;
      erro.classList.add("hidden");
      try {
        resultado = album ? await galeria.atualizarAlbum(album.id, dados) : await galeria.criarAlbum(dados);
        dialogo.close();
      } catch (falha) {
        erro.textContent = falha.message;
        erro.classList.remove("hidden");
      } finally {
        salvar.disabled = false;
      }
    }

    dialogo.addEventListener("close", () => { dialogo.remove(); resolver(resultado); });
    document.body.append(dialogo);
    dialogo.showModal();
    titulo.focus();
  });
}
