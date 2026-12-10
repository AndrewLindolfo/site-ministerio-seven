// Leva nome e e-mail da página "Pessoas cadastradas" para os cadastros de
// integrante e de ADM sem colocar dados pessoais no endereço da página.
const KEY = "seven_cadastro_prefill";
const MAX_AGE_MS = 10 * 60 * 1000;

export function setCadastroPrefill(target = "", data = {}) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({
      target,
      name: String(data.name || "").trim().slice(0, 150),
      email: String(data.email || "").trim().toLowerCase().slice(0, 254),
      savedAt: Date.now()
    }));
  } catch {}
}

export function takeCadastroPrefill(target = "") {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.target !== target) return null;
    sessionStorage.removeItem(KEY);
    if (Date.now() - Number(data.savedAt || 0) > MAX_AGE_MS) return null;
    return { name: String(data.name || ""), email: String(data.email || "") };
  } catch {
    return null;
  }
}
