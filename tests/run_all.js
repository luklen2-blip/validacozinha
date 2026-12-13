import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { createApp } from "../server.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "validacozinha-test-"));
const { server, storesDb } = createApp({ dataDir: tmpDir });

function extractCookie(res) {
  const raw = res.headers.get("set-cookie");
  assert.ok(
    raw && raw.includes("vc_session="),
    "Cookie HttpOnly vc_session deve ser emitido",
  );
  assert.ok(raw.includes("HttpOnly"), "Cookie deve ter flag HttpOnly");
  return raw.split(";")[0];
}

async function run() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health Check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.status, "ok");
    assert.strictEqual(health.app, "ValidaCozinha");

    // 2. Unauthenticated access to protected routes must return 401
    const unauthCat = await fetch(`${baseUrl}/api/catalog`);
    assert.strictEqual(unauthCat.status, 401);
    const unauthBatch = await fetch(`${baseUrl}/api/batches`);
    assert.strictEqual(unauthBatch.status, 401);

    // 3. Wrong PIN must return 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "demo", pin: "0000" }),
    });
    assert.strictEqual(badLogin.status, 401);

    // 4. Register Store A & Login + Seeded ANVISA Catalog
    const regARes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Padaria Alfa", pin: "4321" }),
    });
    assert.strictEqual(regARes.status, 201);
    const regAData = await regARes.json();
    assert.strictEqual(regAData.store.trialDaysLeft, 7, "Nova loja deve ganhar 7 dias grátis");
    assert.strictEqual(regAData.store.trialExpired, false);
    const cookieA = extractCookie(regARes);

    const catRes = await fetch(`${baseUrl}/api/catalog`, {
      headers: { Cookie: cookieA },
    });
    assert.strictEqual(catRes.status, 200);
    const { items } = await catRes.json();
    assert.ok(
      items.length >= 15,
      "Catálogo ANVISA deve vir populado para a nova loja",
    );

    // 5. Create Batch in Store A & Radar PVPS
    const batchRes = await fetch(`${baseUrl}/api/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({
        catalogId: items[0].id,
        storage: "refrigerado",
        operator: "<script>alert(1)</script>Chef Marcos",
        supplierLot: "LOTE-01",
        quantity: "2 kg",
      }),
    });
    assert.strictEqual(batchRes.status, 201);
    const { batch } = await batchRes.json();
    assert.ok(
      !batch.operator.includes("<"),
      "Caracteres XSS devem ser removidos",
    );
    assert.ok(new Date(batch.expiresAt) > new Date(batch.preparedAt));

    // 6. Cross-Tenant Isolation: Store B CANNOT see or modify Store A's batch
    const regBRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Açougue Beta", pin: "9876" }),
    });
    assert.strictEqual(regBRes.status, 201);
    const cookieB = extractCookie(regBRes);

    const listBRes = await fetch(`${baseUrl}/api/batches`, {
      headers: { Cookie: cookieB },
    });
    const listB = await listBRes.json();
    assert.strictEqual(
      listB.batches.length,
      0,
      "Loja B não pode enxergar lotes da Loja A",
    );

    const crossPatch = await fetch(`${baseUrl}/api/batches/${batch.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieB },
      body: JSON.stringify({ status: "usado" }),
    });
    assert.strictEqual(
      crossPatch.status,
      404,
      "Loja B não pode alterar lote da Loja A",
    );

    // Store A updates its own batch
    const patchRes = await fetch(`${baseUrl}/api/batches/${batch.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ status: "usado" }),
    });
    assert.strictEqual(patchRes.status, 200);

    // 7. PIX EMV Checkout
    const pixRes = await fetch(`${baseUrl}/api/checkout/pix`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ planId: "bairro" }),
    });
    assert.strictEqual(pixRes.status, 200);
    const pix = await pixRes.json();
    assert.ok(
      pix.payload.startsWith("000201"),
      "Payload PIX deve seguir padrão EMV Bacen",
    );
    assert.ok(
      pix.payload.includes("luklen2@gmail.com"),
      "Payload PIX deve conter a chave oficial do Luciano",
    );
    assert.strictEqual(pix.plan.amount, 79);

    // 8. Legal Pages, Security Headers & Path Traversal Block
    const termsRes = await fetch(`${baseUrl}/termos`);
    assert.strictEqual(termsRes.status, 200);
    const privacyRes = await fetch(`${baseUrl}/privacidade`);
    assert.strictEqual(privacyRes.status, 200);
    assert.strictEqual(
      healthRes.headers.get("x-content-type-options"),
      "nosniff",
    );
    assert.strictEqual(healthRes.headers.get("x-frame-options"), "DENY");
    assert.ok(
      healthRes.headers
        .get("content-security-policy")
        .includes("default-src 'self'"),
    );

    const traversalRes = await fetch(`${baseUrl}/..%2fpackage.json`);
    const traversalBody = await traversalRes.text();
    assert.ok(
      !traversalBody.includes('"scripts"'),
      "Path traversal não pode expor package.json",
    );

    // 9. Expired 7-day Trial Enforcement (402 Payment Required)
    storesDb.update(regAData.store.id, { trialEndsAt: new Date(Date.now() - 3600000).toISOString() });
    const expiredRes = await fetch(`${baseUrl}/api/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ catalogId: items[0].id, storage: "refrigerado" }),
    });
    assert.strictEqual(expiredRes.status, 402, "Loja com trial expirado deve receber 402");

    console.log(
      "✅ Todos os 9 grupos de testes (7 dias grátis + multi-loja + OWASP) passaram!",
    );
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("❌ Falha nos testes:", err);
  process.exit(1);
});
