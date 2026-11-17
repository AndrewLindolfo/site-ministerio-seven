import { after, before, beforeEach, describe, test } from "node:test";
import { readFile } from "node:fs/promises";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, setDoc } from "firebase/firestore";
import { deleteObject, getBytes, ref, uploadBytes } from "firebase/storage";

const projectId = "ministerio-seven-site";
const primary = { uid: "primary-uid", email: "lindolfoandrew0@gmail.com" };
const secondary = { uid: "secondary-uid", email: "secondary@example.com" };
const apkBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
const validMetadata = {
  contentType: "application/vnd.android.package-archive",
  customMetadata: { app: "ministerio-seven", version: "" }
};
const videoBytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
const videoMetadata = { contentType: "video/mp4", customMetadata: { app: "ministerio-seven", module: "tutoriais" } };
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

async function seedTutorialAccess() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "admins", `email_${secondary.email}`), { uid: secondary.uid, email: secondary.email, active: true, permissions: { tutoriais: { create: true, edit: true, delete: true } } });
    await setDoc(doc(db, "integrantes", "email_member@example.com"), { uid: "member-uid", email: "member@example.com", active: true, permissions: { ensaios: { create: false, edit: false, delete: false }, tutoriais: { view: true } } });
  });
}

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

describe("Tutorial video storage authorization", () => {
  test("administrador autorizado envia, substitui e remove MP4 de até 500 MB", async () => {
    await seedTutorialAccess();
    const storage = testEnv.authenticatedContext(secondary.uid, { email: secondary.email, email_verified: true }).storage();
    const videoRef = ref(storage, `tutorial-videos/${secondary.uid}/1794876465547-tutorial.mp4`);
    await assertSucceeds(uploadBytes(videoRef, videoBytes, videoMetadata));
    await assertSucceeds(uploadBytes(videoRef, videoBytes, videoMetadata));
    await assertSucceeds(deleteObject(videoRef));
  });

  test("integrante autorizado assiste, mas não envia nem exclui", async () => {
    await seedTutorialAccess();
    const adminStorage = testEnv.authenticatedContext(secondary.uid, { email: secondary.email, email_verified: true }).storage();
    const path = `tutorial-videos/${secondary.uid}/1794876465547-membro.mp4`;
    await uploadBytes(ref(adminStorage, path), videoBytes, videoMetadata);
    const memberStorage = testEnv.authenticatedContext("member-uid", { email: "member@example.com", email_verified: true }).storage();
    await assertSucceeds(getBytes(ref(memberStorage, path)));
    await assertFails(uploadBytes(ref(memberStorage, "tutorial-videos/member-uid/1794876465547-invasao.mp4"), videoBytes, videoMetadata));
    await assertFails(deleteObject(ref(memberStorage, path)));
  });

  test("público e integrante sem permissão não acessam o vídeo", async () => {
    await seedTutorialAccess();
    const adminStorage = testEnv.authenticatedContext(secondary.uid, { email: secondary.email, email_verified: true }).storage();
    const path = `tutorial-videos/${secondary.uid}/1794876465547-privado.mp4`;
    await uploadBytes(ref(adminStorage, path), videoBytes, videoMetadata);
    await assertFails(getBytes(ref(testEnv.unauthenticatedContext().storage(), path)));
    const denied = testEnv.authenticatedContext("denied-uid", { email: "denied@example.com", email_verified: true }).storage();
    await assertFails(getBytes(ref(denied, path)));
  });

  test("rejeita extensão, MIME e metadados inválidos", async () => {
    await seedTutorialAccess();
    const storage = testEnv.authenticatedContext(secondary.uid, { email: secondary.email, email_verified: true }).storage();
    await assertFails(uploadBytes(ref(storage, `tutorial-videos/${secondary.uid}/1794876465547-video.mov`), videoBytes, videoMetadata));
    await assertFails(uploadBytes(ref(storage, `tutorial-videos/${secondary.uid}/1794876465547-video.mp4`), videoBytes, { contentType: "video/quicktime", customMetadata: { app: "ministerio-seven", module: "tutoriais" } }));
    await assertFails(uploadBytes(ref(storage, `tutorial-videos/${secondary.uid}/1794876465548-video.mp4`), videoBytes, { contentType: "video/mp4", customMetadata: { app: "outro", module: "tutoriais" } }));
  });
});
