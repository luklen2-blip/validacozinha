const state = { store: null, catalog: [], batches: [], currentLabel: null, tourStep: 0 };

const TOUR_STEPS = [
  {
    title: '1. Controle em 10 segundos (Casa ou Comércio)',
    desc: 'Na aba "Etiquetar", toque em qualquer alimento (ex: Frango Desfiado, Carne Moída, Marmita), escolha Geladeira ou Freezer e salve o lote.',
    tip: 'Dica: Para uso em casa, você nem precisa imprimir — o sistema já guarda a data exata de vencimento no seu celular!',
    tab: 'etiquetar'
  },
  {
    title: '2. Etiqueta Pronta (Térmica ou Folha A4)',
    desc: 'Se você tem pequeno comércio (padaria, açougue, restaurante), imprima na hora em Térmica (50×30mm) ou Folha A4 comum dentro da norma RDC 216.',
    tip: 'Dica: Comece hoje mesmo sem gastar com impressora térmica — use folha A4 ou apenas o controle digital no celular.',
    tab: 'etiquetar'
  },
  {
    title: '3. Radar PVPS (Pare de Jogar Comida Fora)',
    desc: 'Na aba "Radar PVPS", veja tudo por cor: Vermelho (Vencido), Amarelo (Vence Hoje/48h) e Verde (No Prazo).',
    tip: 'Dica: Use "Usado (PVPS)" ao consumir e mande o alerta no WhatsApp da família ou da equipe!',
    tab: 'radar'
  },
  {
    title: '4. 7 Dias Grátis + Planos Casa (R$ 19,90) e Comércio (R$ 79)',
    desc: 'Cadastre seus próprios alimentos na aba "Catálogo" e, após os 7 dias grátis, escolha o plano ideal via PIX Copia e Cola.',
    tip: 'Dica: Cada conta tem dados 100% isolados com senha criptografada.',
    tab: 'planos'
  }
];

function renderTourStep() {
  const step = TOUR_STEPS[state.tourStep];
  qs('#tourStepBadge').textContent = `Passo ${state.tourStep + 1} de ${TOUR_STEPS.length}`;
  qs('#tourTitle').textContent = step.title;
  qs('#tourDesc').textContent = step.desc;
  qs('#tourTip').textContent = step.tip;
  qs('#btnTourPrev').disabled = state.tourStep === 0;
  qs('#btnTourNext').textContent = state.tourStep === TOUR_STEPS.length - 1 ? 'Concluir Guia ✓' : 'Próximo →';
}

function openTour(stepIdx = 0) {
  state.tourStep = stepIdx;
  renderTourStep();
  qs('#tourModal').classList.remove('hidden');
}

const qs = (sel) => document.querySelector(sel);
const formatDateTime = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const esc = (str) =>
  String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function switchTab(tabId) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabId));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}

function renderCatalog() {
  const select = qs('#batchItemSelect');
  qs('#batchItemSelect').innerHTML = state.catalog
    .map((item) => `<option value="${esc(item.id)}">${esc(item.name)} (${esc(item.category)})</option>`)
    .join('');

  qs('#quickChips').innerHTML = state.catalog
    .slice(0, 8)
    .map((item) => `<button class="chip" data-id="${esc(item.id)}">${esc(item.name)}</button>`)
    .join('');

  qs('#catalogList').innerHTML = state.catalog
    .map(
      (item) => `
      <div class="batch-row">
        <div>
          <strong>${esc(item.name)}</strong> <span class="muted">· ${esc(item.category)}</span><br/>
          <small class="muted">Refrig: ${esc(item.daysRefrigerated)}d · Cong: ${esc(item.daysFrozen)}d · Amb: ${esc(item.daysAmbient)}d</small>
        </div>
        <button class="btn btn-sm btn-outline" data-del-cat="${esc(item.id)}">Remover</button>
      </div>`
    )
    .join('');
}

function renderBatches() {
  const active = state.batches.filter((b) => b.status === 'ativo');
  const counts = {
    vencido: active.filter((b) => b.pvpsStatus === 'vencido').length,
    hoje: active.filter((b) => b.pvpsStatus === 'vence_hoje' || b.pvpsStatus === 'atencao').length,
    ok: active.filter((b) => b.pvpsStatus === 'ok').length
  };

  qs('#pvpsCounters').innerHTML = `
    <span class="pill pill-red">${counts.vencido} Vencidos</span>
    <span class="pill pill-amber">${counts.hoje} Hoje/48h</span>
    <span class="pill pill-green">${counts.ok} No Prazo</span>
  `;

  const critical = active.filter((b) => b.pvpsStatus === 'vencido' || b.pvpsStatus === 'vence_hoje');
  const waText = critical.length
    ? `🚨 *Alerta PVPS ValidaCozinha:*\n${critical.map((b) => `• ${b.name} (${b.quantity}) - vence ${formatDateTime(b.expiresAt)}`).join('\n')}`
    : '✅ Tudo dentro da validade no ValidaCozinha!';
  qs('#btnWhatsappAlert').href = `https://wa.me/?text=${encodeURIComponent(waText)}`;

  const list = qs('#batchesList');
  if (!active.length) {
    list.innerHTML = '<p class="muted">Nenhum lote ativo ainda. Gere a primeira etiqueta na aba 1.</p>';
    return;
  }

  const labels = { vencido: 'VENCIDO', vence_hoje: 'VENCE HOJE', atencao: 'ATENÇÃO 48H', ok: 'NO PRAZO' };
  list.innerHTML = active
    .map(
      (b) => `
      <div class="batch-row ${esc(b.pvpsStatus)}">
        <div>
          <strong>${esc(b.name)}</strong> (${esc(b.quantity)}) · <span class="badge">${labels[b.pvpsStatus] || 'ATIVO'}</span><br/>
          <small class="muted">Validade: <strong>${formatDateTime(b.expiresAt)}</strong> · ${esc(b.temperature)} · Resp: ${esc(b.operator)}</small>
        </div>
        <div class="row-gap">
          <button class="btn btn-sm btn-outline" data-reprint="${esc(b.id)}">Etiqueta</button>
          <button class="btn btn-sm btn-primary" data-status-id="${esc(b.id)}" data-status="usado">Usado (PVPS)</button>
          <button class="btn btn-sm btn-outline" data-status-id="${esc(b.id)}" data-status="descartado">Descartar</button>
        </div>
      </div>`
    )
    .join('');
}

function openLabelModal(batch, mode = 'thermal') {
  state.currentLabel = batch;
  const box = qs('#printableLabel');
  box.className = mode === 'a4' ? 'label-a4' : 'label-thermal';
  box.innerHTML = `
    <div style="font-weight:800;font-size:1.1em;border-bottom:1px solid #000;padding-bottom:4px;margin-bottom:6px;">
      ${esc(batch.name).toUpperCase()}
    </div>
    <div><strong>MANIPULAÇÃO:</strong> ${formatDateTime(batch.preparedAt)}</div>
    <div><strong>VALIDADE:</strong> ${formatDateTime(batch.expiresAt)}</div>
    <div><strong>ARMAZENAMENTO:</strong> ${esc(batch.temperature)}</div>
    <div><strong>RESPONSÁVEL:</strong> ${esc(batch.operator)}</div>
    <div><strong>LOTE / QTD:</strong> ${esc(batch.supplierLot)} · ${esc(batch.quantity)}</div>
  `;
  qs('#labelModal').classList.remove('hidden');
}

function setAuthUi(store) {
  state.store = store;
  const isAuthed = Boolean(store);
  qs('#authSection').classList.toggle('hidden', isAuthed);
  qs('#appContent').classList.toggle('hidden', !isAuthed);
  qs('#mainTabs').classList.toggle('hidden', !isAuthed);
  qs('#storeBar').classList.toggle('hidden', !isAuthed);
  if (isAuthed) {
    qs('#storeNameBadge').textContent = `${store.name} (${store.slug})`;
    const trialBadge = qs('#trialBadge');
    if (store.plan === 'trial') {
      trialBadge.classList.remove('hidden');
      trialBadge.textContent = store.trialExpired
        ? 'Teste expirado · Ative PIX'
        : `${store.trialDaysLeft} dias grátis`;
    } else {
      trialBadge.classList.add('hidden');
    }
    const tourKey = `vc_tour_${store.id}`;
    if (!localStorage.getItem(tourKey)) {
      localStorage.setItem(tourKey, '1');
      openTour(0);
    }
  }
}

async function initSession() {
  const me = await api('/api/auth/me');
  setAuthUi(me.authenticated ? me.store : null);
  if (me.authenticated) {
    await loadAll();
  }
}

async function loadAll() {
  const [catData, batchData] = await Promise.all([api('/api/catalog'), api('/api/batches')]);
  state.catalog = catData.items;
  state.batches = batchData.batches;
  renderCatalog();
  renderBatches();
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  qs('#quickChips').addEventListener('click', (e) => {
    const id = e.target.dataset.id;
    if (id) qs('#batchItemSelect').value = id;
  });

  qs('#btnGenerateLabel').addEventListener('click', async () => {
    try {
      const { batch } = await api('/api/batches', {
        method: 'POST',
        body: JSON.stringify({
          catalogId: qs('#batchItemSelect').value,
          storage: qs('#batchStorage').value,
          operator: qs('#batchOperator').value,
          supplierLot: qs('#batchLot').value,
          quantity: qs('#batchQty').value
        })
      });
      await loadAll();
      openLabelModal(batch, 'thermal');
    } catch (err) {
      alert(err.message);
    }
  });

  qs('#batchesList').addEventListener('click', async (e) => {
    const reprintId = e.target.dataset.reprint;
    if (reprintId) {
      const batch = state.batches.find((b) => b.id === reprintId);
      if (batch) openLabelModal(batch, 'thermal');
      return;
    }
    const id = e.target.dataset.statusId;
    const status = e.target.dataset.status;
    if (id && status) {
      await api(`/api/batches/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await loadAll();
    }
  });

  qs('#btnAddCatalog').addEventListener('click', async () => {
    try {
      await api('/api/catalog', {
        method: 'POST',
        body: JSON.stringify({
          name: qs('#newCatName').value,
          category: qs('#newCatGroup').value,
          daysRefrigerated: Number(qs('#newCatRef').value),
          daysFrozen: Number(qs('#newCatFrozen').value)
        })
      });
      qs('#newCatName').value = '';
      await loadAll();
    } catch (err) {
      alert(err.message);
    }
  });

  qs('#catalogList').addEventListener('click', async (e) => {
    const id = e.target.dataset.delCat;
    if (id) {
      await api(`/api/catalog/${id}`, { method: 'DELETE' });
      await loadAll();
    }
  });

  document.querySelectorAll('.btn-plan').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const data = await api('/api/checkout/pix', {
        method: 'POST',
        body: JSON.stringify({ planId: btn.dataset.plan })
      });
      qs('#pixBox').classList.remove('hidden');
      qs('#pixPlanLabel').textContent = `${data.plan.name} — R$ ${data.plan.amount.toFixed(2)}/mês`;
      qs('#pixPayloadText').value = data.payload;
      qs('#pixQrImg').src = data.qrCodeUrl;
      qs('#btnPixWhatsapp').href = data.whatsappUrl;
    });
  });

  qs('#btnCopyPix').addEventListener('click', () => {
    navigator.clipboard?.writeText(qs('#pixPayloadText').value);
    alert('Código PIX Copia e Cola copiado!');
  });

  qs('#btnCloseModal').addEventListener('click', () => qs('#labelModal').classList.add('hidden'));
  qs('#btnModeThermal').addEventListener('click', () => state.currentLabel && openLabelModal(state.currentLabel, 'thermal'));
  qs('#btnModeA4').addEventListener('click', () => state.currentLabel && openLabelModal(state.currentLabel, 'a4'));
  qs('#btnPrintLabel').addEventListener('click', () => window.print());

  qs('#btnLogin').addEventListener('click', async () => {
    try {
      const { store } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ slug: qs('#loginSlug').value, pin: qs('#loginPin').value })
      });
      setAuthUi(store);
      await loadAll();
    } catch (err) {
      alert(err.message);
    }
  });

  qs('#btnDemoLogin').addEventListener('click', async () => {
    qs('#loginSlug').value = 'demo';
    qs('#loginPin').value = '1234';
    qs('#btnLogin').click();
  });

  qs('#btnRegister').addEventListener('click', async () => {
    try {
      const { store } = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name: qs('#regName').value, pin: qs('#regPin').value })
      });
      alert(`Cozinha criada! Seu código de acesso é: ${store.slug}`);
      setAuthUi(store);
      await loadAll();
    } catch (err) {
      alert(err.message);
    }
  });

  qs('#btnLogout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setAuthUi(null);
  });

  qs('#btnOpenTour').addEventListener('click', () => openTour(0));
  qs('#btnCloseTour').addEventListener('click', () => qs('#tourModal').classList.add('hidden'));
  qs('#btnTourPrev').addEventListener('click', () => {
    if (state.tourStep > 0) {
      state.tourStep -= 1;
      renderTourStep();
    }
  });
  qs('#btnTourTry').addEventListener('click', () => {
    switchTab(TOUR_STEPS[state.tourStep].tab);
    qs('#tourModal').classList.add('hidden');
  });
  qs('#btnTourNext').addEventListener('click', () => {
    if (state.tourStep < TOUR_STEPS.length - 1) {
      state.tourStep += 1;
      renderTourStep();
    } else {
      qs('#tourModal').classList.add('hidden');
    }
  });

  initSession();
});
