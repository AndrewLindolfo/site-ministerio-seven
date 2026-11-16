const PUBLIC_NAV_ITEMS = [
  { label: "Início", href: "./index.html" },
  { label: "Músicas", href: "./musicas.html" },
  { label: "Cifras", href: "./cifras.html" },
  { label: "Agenda", href: "./agenda.html" },
  { label: "Álbuns", href: "./fotos.html" },
  { label: "Downloads", href: "./downloads.html" },
  { label: "Ferramentas", href: "./ferramentas.html" },
  { label: "Contato", href: "./contato.html" },
  { label: "Aplicativo", action: "android-app" }
];

function normalizePath(path = "") {
  const clean = String(path).split(/[?#]/)[0].replace(/\/$/, "");
  return clean.split("/").pop()?.replace(/\.html$/i, "") || "index";
}

function createLink(item, mobile = false) {
  const { label, href, action } = item;
  if (action === "android-app") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.className = mobile ? "mobile-nav-link mobile-nav-action hidden" : "main-nav-action hidden";
    button.dataset.androidAppTrigger = "true";
    return button;
  }
  const link = document.createElement("a");
  link.href = href;
  link.textContent = label;
  if (mobile) link.className = "mobile-nav-link";
  if (normalizePath(location.pathname) === normalizePath(href)) {
    link.classList.add("is-current");
    link.setAttribute("aria-current", "page");
  }
  return link;
}

function rebuildDesktopNavigation(nav) {
  nav.replaceChildren(...PUBLIC_NAV_ITEMS.map((item) => createLink(item)));
}

function rebuildMobileNavigation(nav) {
  const close = nav.querySelector("#mobile-menu-close") || document.createElement("button");
  if (!close.id) {
    close.type = "button";
    close.id = "mobile-menu-close";
    close.setAttribute("aria-label", "Fechar menu");
    close.textContent = "✕";
  }
  nav.replaceChildren(
    close,
    ...PUBLIC_NAV_ITEMS.map((item) => createLink(item, true))
  );
}

export function initPublicNavigation() {
  document.querySelectorAll(".main-nav").forEach(rebuildDesktopNavigation);
  document.querySelectorAll(".mobile-menu-panel").forEach(rebuildMobileNavigation);
}

