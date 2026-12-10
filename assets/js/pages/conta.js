import { getCurrentPublicUser, openPublicAuthModal, takeAfterProfileUrl, watchPublicAuth } from "../public-auth.js";
import { normalizeProfilePhotoUrl, savePublicUserProfile } from "../services/public-user-service.js";
import { cleanPersonName, hasFullName, joinPersonName, profileHasFullName } from "../lib/person-name.js";
import { sendEmailVerification } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

function $(selector) {
  return document.querySelector(selector);
}

const completionRequested = new URLSearchParams(window.location.search).get("completar") === "1";

function fillProfile(user, profile = null) {
  const firstName = profile?.firstName || user?.displayName?.split(" ")?.[0] || "";
  const lastName = profile?.lastName || user?.displayName?.split(" ").slice(1).join(" ") || "";
  const displayName = profile?.displayName || user?.displayName || [firstName, lastName].filter(Boolean).join(" ");
  const email = profile?.email || user?.email || "";
  const phone = profile?.phone || "";
  const photoURL = normalizeProfilePhotoUrl(profile?.photoURL || user?.photoURL) || "/assets/img/v7/icon_120.png";

  $("#conta-photo").src = photoURL;
  $("#conta-photo").onerror = () => { $("#conta-photo").src = "/assets/img/v7/icon_120.png"; };
  $("#conta-display-name").textContent = displayName || "Minha conta";
  $("#conta-status").textContent = email || "Usuário autenticado";
  $("#conta-first-name").value = firstName;
  $("#conta-last-name").value = lastName;
  $("#conta-email").value = email;
  $("#conta-phone").value = phone;

  const incomplete = !profileHasFullName({ firstName, lastName, displayName });
  $("#conta-complete-banner")?.classList.toggle("hidden", !incomplete);
  if (incomplete) $(firstName ? "#conta-last-name" : "#conta-first-name")?.focus();
}

function updateVerificationBox(user) {
  const usesPassword = (user?.providerData || []).some((item) => item?.providerId === "password");
  $("#conta-verify-box")?.classList.toggle("hidden", !(usesPassword && user?.emailVerified === false));
}

function setFormError(message = "") {
  const node = $("#conta-form-error");
  if (node) node.textContent = message;
}

function setLoggedOutState() {
  $("#conta-display-name").textContent = "Sua conta";
  $("#conta-status").textContent = "Faça login para continuar.";
  $("#conta-photo").src = "assets/img/v7/icon_120.png";
  $("#conta-form")?.classList.add("hidden");
  $("#conta-complete-banner")?.classList.add("hidden");
  $("#conta-verify-box")?.classList.add("hidden");
  $("#conta-login-state")?.classList.remove("hidden");
}

function setLoggedInState() {
  $("#conta-form")?.classList.remove("hidden");
  $("#conta-login-state")?.classList.add("hidden");
}

document.addEventListener("DOMContentLoaded", () => {
  $("#conta-login-button")?.addEventListener("click", openPublicAuthModal);

  $("#conta-verify-resend")?.addEventListener("click", async (event) => {
    const user = getCurrentPublicUser()?.firebaseUser;
    if (!user) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await sendEmailVerification(user);
      alert("Enviamos um novo e-mail de confirmação. Confira também a caixa de spam.");
    } catch (error) {
      console.error("Erro ao reenviar confirmação:", error);
      alert(String(error?.code || "") === "auth/too-many-requests"
        ? "Já enviamos vários e-mails. Aguarde alguns minutos e tente de novo."
        : "Não foi possível reenviar agora.");
    } finally {
      button.disabled = false;
    }
  });

  $("#conta-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const publicUser = getCurrentPublicUser();
    const user = publicUser?.firebaseUser;
    if (!user?.uid) {
      openPublicAuthModal();
      return;
    }

    const firstName = cleanPersonName($("#conta-first-name").value);
    const lastName = cleanPersonName($("#conta-last-name").value);
    const email = String(user.email || "").trim().toLowerCase();
    const phone = $("#conta-phone").value.trim();
    const displayName = joinPersonName(firstName, lastName);

    if (!firstName || !lastName || !hasFullName(displayName)) {
      setFormError("Preencha seu nome e sobrenome para continuar.");
      $(firstName ? "#conta-last-name" : "#conta-first-name")?.focus();
      return;
    }
    setFormError("");

    const photoURL = publicUser?.photoURL && !publicUser.photoURL.includes("/assets/img/v7/") ? publicUser.photoURL : (user.photoURL || "");
    const submitButton = event.currentTarget.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    try {
      await savePublicUserProfile(user.uid, { firstName, lastName, displayName, email, phone, photoURL });
      Object.assign(publicUser, { firstName, lastName, displayName, phone });
      fillProfile(user, { firstName, lastName, displayName, email, phone, photoURL });
      const nextUrl = completionRequested ? takeAfterProfileUrl() : "";
      if (completionRequested) {
        alert("Tudo certo! Seu nome foi salvo.");
        window.location.href = nextUrl || "/";
        return;
      }
      alert("Conta salva com sucesso.");
    } catch (error) {
      console.error("Erro ao salvar conta:", error);
      alert("Não foi possível salvar sua conta agora.");
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });

  watchPublicAuth(async (user) => {
    if (!user) {
      setLoggedOutState();
      return;
    }
    setLoggedInState();
    fillProfile(user, getCurrentPublicUser());
    updateVerificationBox(user);
  });
});
