import { listAlbuns } from "../services/albuns-service.js";
import { galeria, observarLogin, urlGaleria, formatarData } from "../services/galeria-service.js";
import { icone } from "../icones-galeria.js";

let googleAlbuns = null;
let carregando = 0;

function setMessage(grid, message) {
  grid.replaceChildren();
  const text = document.createElement("p");
  text.textContent = message;
  grid.appendChild(text);
}

function card({ href, externo, capa, titulo, data, selo, detalhe }) {
  const link = document.createElement("a");
  link.className = "destaque-box";
  link.href = href;
  if (externo) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  if (capa) {
    const image = document.createElement("img");
    image.src = capa;
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    link.appendChild(image);
  } else {
    const vazio = document.createElement("div");
    vazio.className = "destaque-box-vazio";
    vazio.append(icone("photo_camera"));
    link.appendChild(vazio);
  }
  const title = document.createElement("strong");
  title.textContent = titulo;
  link.appendChild(title);
  if (data) {
    const d = document.createElement("span");
    d.className = "destaque-box-data";
    d.append(icone("calendar_month"), data);
    link.appendChild(d);
  }
  if (detalhe || selo) {
    const info = document.createElement("span");
    info.className = "destaque-box-info";
    if (selo) {
      const s = document.createElement("em");
      s.className = "selo-integrantes";
      s.append(icone("lock"), selo);
      info.append(s);
    }
    if (detalhe) info.append(detalhe);
    link.appendChild(info);
  }
  return link;
}

function renderAlbuns(grid, seven = [], google = []) {
  grid.replaceChildren();
  if (!seven.length && !google.length) {
    setMessage(grid, "Nenhum álbum disponível.");
    return;
  }
  for (const a of seven) {
    const partes = [];
    if (a.fotos) partes.push(`${a.fotos} foto${a.fotos > 1 ? "s" : ""}`);
    if (a.videos) partes.push(`${a.videos} vídeo${a.videos > 1 ? "s" : ""}`);
    grid.appendChild(card({
      href: `album.html?id=${encodeURIComponent(a.id)}`,
      capa: a.capaUrl ? urlGaleria(a.capaUrl) : "",
      titulo: a.titulo,
      data: formatarData(a.dataEvento),
      selo: a.visivelPublico ? "" : "Só integrantes",
      detalhe: partes.join(" · ")
    }));
  }
  for (const item of google) {
    grid.appendChild(card({ href: item.albumUrl, externo: true, capa: item.coverUrl, titulo: item.title }));
  }
}

async function carregar(grid) {
  const minha = ++carregando;
  const [sevenRes, googleRes] = await Promise.allSettled([
    galeria.listarAlbuns(),
    googleAlbuns ? Promise.resolve(googleAlbuns) : listAlbuns(true)
  ]);
  if (minha !== carregando) return; // chegou um login/logout no meio
  if (googleRes.status === "fulfilled") googleAlbuns = googleRes.value;
  else console.error("Não foi possível carregar os álbuns do Google Fotos.", googleRes.reason);
  if (sevenRes.status === "rejected") console.error("Não foi possível carregar os Álbuns Seven.", sevenRes.reason);
  if (sevenRes.status === "rejected" && googleRes.status === "rejected") {
    setMessage(grid, "Não foi possível carregar os álbuns.");
    return;
  }
  renderAlbuns(grid, sevenRes.value || [], googleAlbuns || []);
}

document.addEventListener("DOMContentLoaded", () => {
  const grid = document.getElementById("albuns-grid");
  if (!grid) return;
  setMessage(grid, "Carregando álbuns...");
  // recarrega quando a pessoa entra ou sai: integrantes veem também os álbuns ocultos
  observarLogin(() => carregar(grid));
});
