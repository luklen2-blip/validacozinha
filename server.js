import crypto from 'crypto';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JsonDB } from './database/JsonDB.js';
import { ensureCatalogSeed } from './database/seedAnvisa.js';
import { generatePixPayload, getPixQrCodeUrl } from './lib/pix.js';
import { renderLegalPage } from './lib/legal.js';
import {
  applySecurityHeaders,
  createRateLimiter,
  hashSecret,
  parseCookies,
  resolveSafePublicFile,
  sanitizeText,
  signSessionToken,
  toSlug,
  verifySecret,
  verifySessionToken
} from './lib/security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const PLANS = {
  casa: { id: 'casa', name: 'Plano Casa & Família', amount: 19.9 },
  bairro: { id: 'bairro', name: 'Plano Comércio Bairro', amount: 79.0 },
  pro: { id: 'pro', name: 'Plano Comércio Pro', amount: 129.0 }
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) reject(new Error('Payload muito grande'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function resolveStaticFile(targetFile) {
  return (
    resolveSafePublicFile(__dirname, targetFile) ||
    resolveSafePublicFile(process.cwd(), targetFile)
  );
}

function computePvpsStatus(expiresAtIso, status) {
  if (status && status !== 'ativo') return status;
  const now = new Date();
  const exp = new Date(expiresAtIso);
  const diffHours = (exp.getTime() - now.getTime()) / (1000 * 60 * 60);
  if (diffHours < 0) return 'vencido';
  if (diffHours <= 24) return 'vence_hoje';
  if (diffHours <= 48) return 'atencao';
  return 'ok';
}

function resolveShelfLife(item, storage) {
  if (storage === 'congelado') {
    return {
      days: Number(item.daysFrozen || 0),
      temperature: item.tempFrozen || 'Congelado -18°C',
      storageLabel: 'Congelado'
    };
  }
  if (storage === 'ambiente') {
    return {
      days: Number(item.daysAmbient || 1),
      temperature: 'Temperatura Ambiente',
      storageLabel: 'Ambiente'
    };
  }
  return {
    days: Number(item.daysRefrigerated || 3),
    temperature: item.tempRef || 'Refrigerado até 4°C',
    storageLabel: 'Refrigerado'
  };
}

function setSessionCookie(res, token) {
  const isProd = process.env.NODE_ENV === 'production';
  const flags = [`vc_session=${encodeURIComponent(token)}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800'];
  if (isProd) flags.push('Secure');
  res.setHeader('Set-Cookie', flags.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'vc_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

function getTrialStatus(store) {
  if (!store) return { trialDaysLeft: 0, trialExpired: false };
  if (store.plan && store.plan !== 'trial') {
    return { trialDaysLeft: 0, trialExpired: false };
  }
  const endsAt = store.trialEndsAt
    ? new Date(store.trialEndsAt).getTime()
    : new Date(store.createdAt || Date.now()).getTime() + 7 * 86400000;
  const diffMs = endsAt - Date.now();
  const trialDaysLeft = Math.max(0, Math.ceil(diffMs / 86400000));
  return { trialDaysLeft, trialExpired: diffMs <= 0 };
}

function serializeStore(store) {
  const trial = getTrialStatus(store);
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    plan: store.plan || 'trial',
    trialEndsAt: store.trialEndsAt,
    ...trial
  };
}

function ensureDemoStore(storesDb, catalogDb) {
  if (storesDb.findById('store_demo')) return;
  storesDb.insert({
    id: 'store_demo',
    name: 'Padaria Demonstração',
    slug: 'demo',
    pinHash: hashSecret('1234'),
    plan: 'trial',
    trialEndsAt: new Date(Date.now() + 7 * 86400000).toISOString()
  });
  ensureCatalogSeed(catalogDb, 'store_demo');
}

export function createApp({ dataDir, rateLimitMax = 300, sessionSecret } = {}) {
  const dbDir = dataDir || path.join(__dirname, 'database', 'data');
  const storesDb = new JsonDB('stores', dbDir);
  const catalogDb = new JsonDB('catalog', dbDir);
  const batchesDb = new JsonDB('batches', dbDir);
  ensureDemoStore(storesDb, catalogDb);

  const secret = sessionSecret || process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  const checkGlobalLimit = createRateLimiter({ max: rateLimitMax });
  const checkAuthLimit = createRateLimiter({ max: 20 });

  function getAuthenticatedStore(req) {
    const cookies = parseCookies(req.headers.cookie);
    const payload = verifySessionToken(cookies.vc_session, secret);
    if (!payload?.storeId) return null;
    return storesDb.findById(payload.storeId);
  }

  const server = http.createServer(async (req, res) => {
    applySecurityHeaders(res);
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress;
    if (!checkGlobalLimit(clientIp)) {
      return sendJson(res, 429, { error: 'Muitas requisições deste IP. Aguarde alguns minutos.' });
    }

    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        status: 'ok',
        app: process.env.APP_NAME || 'ValidaCozinha',
        version: '2.0.0',
        uptime_seconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === '/termos' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderLegalPage('terms'));
    }

    if (pathname === '/privacidade' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderLegalPage('privacy'));
    }

    try {
      // --- AUTH ROUTES ---
      if (pathname === '/api/auth/me' && req.method === 'GET') {
        const store = getAuthenticatedStore(req);
        if (!store) return sendJson(res, 200, { authenticated: false, store: null });
        return sendJson(res, 200, { authenticated: true, store: serializeStore(store) });
      }

      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        clearSessionCookie(res);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/auth/register' && req.method === 'POST') {
        if (!checkAuthLimit(clientIp)) {
          return sendJson(res, 429, { error: 'Muitas tentativas de acesso. Aguarde 15 minutos.' });
        }
        const body = await readJsonBody(req);
        const name = sanitizeText(body.name, 60);
        const pin = String(body.pin || '').trim();
        if (!name || pin.length < 4) {
          return sendJson(res, 400, { error: 'Informe o nome da cozinha e um PIN/senha com 4+ caracteres' });
        }
        const baseSlug = toSlug(name) || `cozinha-${Date.now().toString().slice(-4)}`;
        const existingSlug = storesDb.findAll((s) => s.slug === baseSlug).length > 0;
        const slug = existingSlug ? `${baseSlug}-${Date.now().toString().slice(-3)}` : baseSlug;

        const store = storesDb.insert({
          id: `store_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          slug,
          pinHash: hashSecret(pin),
          plan: 'trial',
          trialEndsAt: new Date(Date.now() + 7 * 86400000).toISOString()
        });
        ensureCatalogSeed(catalogDb, store.id);
        const token = signSessionToken({ storeId: store.id, exp: Date.now() + 7 * 86400000 }, secret);
        setSessionCookie(res, token);
        return sendJson(res, 201, { store: serializeStore(store) });
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        if (!checkAuthLimit(clientIp)) {
          return sendJson(res, 429, { error: 'Muitas tentativas de acesso. Aguarde 15 minutos.' });
        }
        const body = await readJsonBody(req);
        const slug = toSlug(body.slug || body.name || '');
        const pin = String(body.pin || '').trim();
        const store = storesDb.findAll((s) => s.slug === slug)[0];
        if (!store || !verifySecret(pin, store.pinHash)) {
          return sendJson(res, 401, { error: 'Código da cozinha ou PIN inválido' });
        }
        const token = signSessionToken({ storeId: store.id, exp: Date.now() + 7 * 86400000 }, secret);
        setSessionCookie(res, token);
        return sendJson(res, 200, { store: serializeStore(store) });
      }

      // --- PUBLIC PIX CHECKOUT ---
      if (pathname === '/api/checkout/pix' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const plan = PLANS[body.planId] || PLANS.bairro;
        const authStore = getAuthenticatedStore(req);
        const storeName = sanitizeText(body.storeName || authStore?.name || 'Cozinha Parceira', 60);
        const pixKey = process.env.PIX_KEY || 'luklen2@gmail.com';
        const merchantName = process.env.PIX_MERCHANT || 'Luciano Sant Anna';
        const merchantCity = process.env.PIX_CITY || 'SAO PAULO';
        const txId = `VC${Date.now().toString().slice(-8)}`;
        const payload = generatePixPayload({
          pixKey,
          name: merchantName,
          city: merchantCity,
          amount: plan.amount,
          txId
        });

        const waMsg = encodeURIComponent(
          `Olá! Quero ativar o *${plan.name}* (R$ ${plan.amount.toFixed(2)}/mês) do *ValidaCozinha* para *${storeName}*. Código PIX gerado: ${txId}.`
        );
        const waPhone = (process.env.SUPPORT_WHATSAPP || '5511999999999').replace(/\D/g, '');
        return sendJson(res, 200, {
          plan,
          txId,
          payload,
          qrCodeUrl: getPixQrCodeUrl(payload),
          whatsappUrl: `https://wa.me/${waPhone}?text=${waMsg}`
        });
      }

      // --- PROTECTED MULTI-TENANT ROUTES ---
      if (pathname.startsWith('/api/catalog') || pathname.startsWith('/api/batches')) {
        const store = getAuthenticatedStore(req);
        if (!store) {
          return sendJson(res, 401, { error: 'Autenticação necessária. Entre com o código e PIN da cozinha.' });
        }

        if (pathname === '/api/catalog' && req.method === 'GET') {
          return sendJson(res, 200, {
            items: catalogDb.findAll((item) => item.tenantId === store.id)
          });
        }

        if (pathname === '/api/catalog' && req.method === 'POST') {
          if (getTrialStatus(store).trialExpired) {
            return sendJson(res, 402, {
              error: 'Seus 7 dias de teste grátis terminaram. Ative um plano via PIX na aba Planos.'
            });
          }
          const body = await readJsonBody(req);
          const cleanName = sanitizeText(body.name, 80);
          if (!cleanName) {
            return sendJson(res, 400, { error: 'Nome do insumo é obrigatório' });
          }
          const created = catalogDb.insert({
            tenantId: store.id,
            name: cleanName,
            category: sanitizeText(body.category || 'Geral', 40) || 'Geral',
            daysRefrigerated: Math.max(0, Math.min(3650, Number(body.daysRefrigerated ?? 3))),
            daysFrozen: Math.max(0, Math.min(3650, Number(body.daysFrozen ?? 30))),
            daysAmbient: Math.max(0, Math.min(3650, Number(body.daysAmbient ?? 0))),
            tempRef: sanitizeText(body.tempRef || 'Refrigerado até 4°C', 40),
            tempFrozen: sanitizeText(body.tempFrozen || 'Congelado -18°C', 40)
          });
          return sendJson(res, 201, { item: created });
        }

        if (pathname.startsWith('/api/catalog/') && req.method === 'DELETE') {
          const id = pathname.split('/').pop();
          const item = catalogDb.findById(id);
          if (!item || item.tenantId !== store.id) {
            return sendJson(res, 404, { error: 'Insumo não encontrado' });
          }
          catalogDb.delete(id);
          return sendJson(res, 200, { ok: true });
        }

        if (pathname === '/api/batches' && req.method === 'GET') {
          const enriched = batchesDb
            .findAll((b) => b.tenantId === store.id)
            .map((b) => ({ ...b, pvpsStatus: computePvpsStatus(b.expiresAt, b.status) }))
            .sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt));
          return sendJson(res, 200, { batches: enriched });
        }

        if (pathname === '/api/batches' && req.method === 'POST') {
          if (getTrialStatus(store).trialExpired) {
            return sendJson(res, 402, {
              error: 'Seus 7 dias de teste grátis terminaram. Ative um plano via PIX na aba Planos.'
            });
          }
          const body = await readJsonBody(req);
          const candidateItem = body.catalogId ? catalogDb.findById(body.catalogId) : null;
          const catalogItem = candidateItem && candidateItem.tenantId === store.id ? candidateItem : null;
          const productName = sanitizeText(body.name || catalogItem?.name || '', 80);
          if (!productName) {
            return sendJson(res, 400, { error: 'Selecione um insumo ou informe o nome' });
          }

          const storage = body.storage || 'refrigerado';
          const shelf = catalogItem
            ? resolveShelfLife(catalogItem, storage)
            : {
                days: Math.max(0, Math.min(3650, Number(body.customDays ?? 3))),
                temperature: storage === 'congelado' ? 'Congelado -18°C' : 'Refrigerado até 4°C',
                storageLabel: storage === 'congelado' ? 'Congelado' : 'Refrigerado'
              };

          if (shelf.days <= 0) {
            return sendJson(res, 400, {
              error: `Armazenamento "${shelf.storageLabel}" não recomendado para ${productName}`
            });
          }

          const preparedAt = new Date();
          const expiresAt = new Date(preparedAt.getTime() + shelf.days * 24 * 60 * 60 * 1000);
          const batch = batchesDb.insert({
            tenantId: store.id,
            catalogId: catalogItem?.id || null,
            name: productName,
            category: catalogItem?.category || 'Geral',
            storage,
            storageLabel: shelf.storageLabel,
            temperature: shelf.temperature,
            shelfDays: shelf.days,
            preparedAt: preparedAt.toISOString(),
            expiresAt: expiresAt.toISOString(),
            operator: sanitizeText(body.operator || 'Cozinha', 50) || 'Cozinha',
            supplierLot: sanitizeText(body.supplierLot || 'Interno', 50) || 'Interno',
            quantity: sanitizeText(body.quantity || '1 un', 30) || '1 un',
            status: 'ativo'
          });
          return sendJson(res, 201, {
            batch: { ...batch, pvpsStatus: computePvpsStatus(batch.expiresAt, batch.status) }
          });
        }

        if (pathname.startsWith('/api/batches/') && req.method === 'PATCH') {
          const id = pathname.split('/').pop();
          const existing = batchesDb.findById(id);
          if (!existing || existing.tenantId !== store.id) {
            return sendJson(res, 404, { error: 'Lote não encontrado' });
          }
          const body = await readJsonBody(req);
          const allowed = ['ativo', 'usado', 'descartado'];
          if (!allowed.includes(body.status)) {
            return sendJson(res, 400, { error: 'Status inválido' });
          }
          const updated = batchesDb.update(id, { status: body.status });
          return sendJson(res, 200, { batch: updated });
        }
      }
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Erro ao processar requisição' });
    }

    const target = pathname === '/' ? 'index.html' : pathname;
    const filePath = resolveStaticFile(target) || resolveStaticFile('index.html');
    if (!filePath) {
      return sendJson(res, 404, { error: 'Arquivo não encontrado' });
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return { server, storesDb, catalogDb, batchesDb };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createApp();
  server.listen(port, () => {
    console.log(`ValidaCozinha 24/7 rodando na porta ${port}`);
  });
}
