// Regras do nome de quem se cadastra no site.
// Exigimos pelo menos nome e sobrenome (duas palavras com 2+ letras cada);
// quem quiser pode informar o nome completo.

export function cleanPersonName(value = "") {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function nameWords(value = "") {
  return cleanPersonName(value)
    .split(" ")
    .filter((word) => word.replace(/[^\p{L}]/gu, "").length >= 2);
}

export function hasFullName(value = "") {
  return nameWords(value).length >= 2;
}

export function splitFullName(value = "") {
  const clean = cleanPersonName(value);
  if (!clean) return { firstName: "", lastName: "" };
  const [firstName, ...rest] = clean.split(" ");
  return { firstName, lastName: rest.join(" ") };
}

export function joinPersonName(firstName = "", lastName = "") {
  return cleanPersonName([firstName, lastName].filter(Boolean).join(" "));
}

export function profileHasFullName(profile = null) {
  if (!profile) return false;
  const first = cleanPersonName(profile.firstName);
  const last = cleanPersonName(profile.lastName);
  if (first && last) return hasFullName(`${first} ${last}`);
  return hasFullName(profile.displayName || "");
}

export function describeProvider(providerId = "") {
  switch (String(providerId || "")) {
    case "google":
    case "google.com":
      return "Google";
    case "password":
      return "E-mail e senha";
    default:
      return providerId ? String(providerId) : "Não informado";
  }
}

export function normalizeProviderId(user = null) {
  const ids = (user?.providerData || []).map((item) => String(item?.providerId || ""));
  if (ids.includes("google.com")) return "google";
  if (ids.includes("password")) return "password";
  return ids[0] ? ids[0].slice(0, 40) : "";
}
