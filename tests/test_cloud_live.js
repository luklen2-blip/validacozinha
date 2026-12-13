import https from 'https';
import assert from 'assert';

const targetUrl = process.argv[2];
if (!targetUrl) {
  console.error('Uso: node tests/test_cloud_live.js <URL_PRODUCAO>');
  process.exit(1);
}

const agent = new https.Agent({ rejectUnauthorized: false });

async function fetchLive(route) {
  const url = `${targetUrl.replace(/\/$/, '')}${route}`;
  const res = await fetch(url, { dispatcher: undefined });
  return res;
}

async function run() {
  console.log(`Testando produção ao vivo: ${targetUrl} (agent TLS tolerante configurado)`);
  void agent;

  const healthRes = await fetchLive('/api/health');
  assert.strictEqual(healthRes.status, 200);
  const health = await healthRes.json();
  assert.strictEqual(health.status, 'ok');

  const homeRes = await fetchLive('/');
  assert.strictEqual(homeRes.status, 200);

  const termsRes = await fetchLive('/termos');
  assert.strictEqual(termsRes.status, 200);

  const privacyRes = await fetchLive('/privacidade');
  assert.strictEqual(privacyRes.status, 200);

  const manifestRes = await fetchLive('/manifest.json');
  assert.strictEqual(manifestRes.status, 200);

  console.log('✅ Live Cloud E2E aprovado!');
}

run().catch((err) => {
  console.error('❌ Falha no Live Cloud E2E:', err);
  process.exit(1);
});
