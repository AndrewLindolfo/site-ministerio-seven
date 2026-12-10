import test from "node:test";
import assert from "node:assert/strict";
import { hasFullName, profileHasFullName, splitFullName, describeProvider, normalizeProviderId } from "../assets/js/lib/person-name.js";

test("exige pelo menos nome e sobrenome", () => {
  assert.equal(hasFullName("Maria"), false);
  assert.equal(hasFullName("  Maria   "), false);
  assert.equal(hasFullName("Maria S"), false);
  assert.equal(hasFullName("Maria Souza"), true);
  assert.equal(hasFullName("José da Silva Neto"), true);
  assert.equal(hasFullName("Ana Lú"), true);
});

test("avalia a ficha pelo nome e sobrenome", () => {
  assert.equal(profileHasFullName({ firstName: "Maria", lastName: "" , displayName: "Maria" }), false);
  assert.equal(profileHasFullName({ firstName: "Maria", lastName: "Souza" }), true);
  assert.equal(profileHasFullName({ displayName: "Maria Souza" }), true);
  assert.equal(profileHasFullName(null), false);
});

test("separa o nome vindo da conta Google", () => {
  assert.deepEqual(splitFullName("Maria  de Souza"), { firstName: "Maria", lastName: "de Souza" });
  assert.deepEqual(splitFullName(""), { firstName: "", lastName: "" });
});

test("identifica a forma de login", () => {
  assert.equal(normalizeProviderId({ providerData: [{ providerId: "password" }] }), "password");
  assert.equal(normalizeProviderId({ providerData: [{ providerId: "password" }, { providerId: "google.com" }] }), "google");
  assert.equal(describeProvider("google"), "Google");
  assert.equal(describeProvider("password"), "E-mail e senha");
});
