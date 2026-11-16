import { after, before, beforeEach, describe, test } from "node:test";
import { readFile } from "node:fs/promises";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, setDoc } from "firebase/firestore";
import { deleteObject, getBytes, ref, uploadBytes } from "firebase/storage";

const projectId = "ministerio-seven-storage-rules-test";
const primary = { uid: "primary-uid", email: "lindolfoandrew0@gmail.com" };
const secondary = { uid: "secondary-uid", email: "secondary@example.com" };
const apkBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
const validMetadata = {
  contentType: "application/vnd.android.package-archive",
  customMetadata: { app: "ministerio-seven", version: "" }
};
let testEnv;

async function seedPrimaryAdmin() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "admins", "master"), {
      uid: primary.uid,
      email: primary.email,
      active: true,
      isPrimary: true
    });
  });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: await readFile("firestore.rules", "utf8") },
    storage: { rules: await readFile("storage.rules", "utf8") }
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.clearStorage();
  await seedPrimaryAdmin();
});

after(async () => {
  await testEnv?.cleanup();
});

describe("APK storage authorization", () => {
  test("o administrador principal envia e remove um APK sem informar versão", async () => {
    const storage = testEnv.authenticatedContext(primary.uid, {
      email: primary.email,
      email_verified: true
    }).storage();
    const apkRef = ref(storage, "app-releases/ministerio-seven-sem-versao.apk");

    await assertSucceeds(uploadBytes(apkRef, apkBytes, validMetadata));
    await assertSucceeds(deleteObject(apkRef));
  });

  test("outros usuários não enviam APKs", async () => {
    const storage = testEnv.authenticatedContext(secondary.uid, {
      email: secondary.email,
      email_verified: true
    }).storage();

    await assertFails(uploadBytes(
      ref(storage, "app-releases/ministerio-seven-bloqueado.apk"),
      apkBytes,
      validMetadata
    ));
  });

  test("uma sessão não verificada da conta principal é recusada", async () => {
    const storage = testEnv.authenticatedContext(primary.uid, {
      email: primary.email,
      email_verified: false
    }).storage();

    await assertFails(uploadBytes(
      ref(storage, "app-releases/ministerio-seven-nao-verificado.apk"),
      apkBytes,
      validMetadata
    ));
  });

  test("o upload rejeita tipo ou metadados inválidos", async () => {
    const storage = testEnv.authenticatedContext(primary.uid, {
      email: primary.email,
      email_verified: true
    }).storage();

    await assertFails(uploadBytes(
      ref(storage, "app-releases/ministerio-seven-invalido.apk"),
      apkBytes,
      { contentType: "application/octet-stream", customMetadata: { app: "outro", version: "" } }
    ));
  });

  test("o público baixa somente quando conhece o caminho exato", async () => {
    const adminStorage = testEnv.authenticatedContext(primary.uid, {
      email: primary.email,
      email_verified: true
    }).storage();
    const path = "app-releases/ministerio-seven-publico.apk";
    await assertSucceeds(uploadBytes(ref(adminStorage, path), apkBytes, validMetadata));

    const publicStorage = testEnv.unauthenticatedContext().storage();
    await assertSucceeds(getBytes(ref(publicStorage, path)));
  });
});
