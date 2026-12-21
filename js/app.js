import { createStore } from './store.js';

/* ---------------- 고르는 항목 (이름을 바꾸려면 여기만 고치면 됩니다) ---------------- */

const SELLERS = ['연수풀잎', '아트레더'];        // 주문처
const CHANNELS = ['전화', '방문', '우체국'];      // 주문 방법

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  store: null,
  orders: [],
  products: [],
  loaded: false,
  filter: 'pending',
  sellerFilter: 'all',
  layout: localStorage.getItem('pulip-list-layout') === 'rows' ? 'rows' : 'cards', // 크게(cards) / 목록(rows)
  query: '',
  view: 'loading',
  editingId: null,         // 고치는 중인 주문 id (새 주문이면 null)
  user: null,
  staff: [],               // 함께 쓰는 사람 [{id: 이메일, addedBy, addedAt}]
  staffError: false,
  editingProductId: null,  // 이름을 고치는 중인 상품 id
  newPhoto: null,          // 새 상품에 넣을 사진(줄인 것)
  priceAuto: false,        // 주문 가격을 상품 가격으로 자동으로 채운 상태인지
  photoTarget: null,       // 사진을 고르는 대상: 'new' 또는 상품 id
  viewerPid: null,         // 크게 보고 있는 사진의 상품 id
  formHash: '',
  formDirty: false,
  unsubs: [],
  inAppNav: false,         // 앱 안에서 목록 → 적기 화면으로 왔는지
  productsWarned: false,
};

/* ---------------- 날짜·글자 도우미 ---------------- */

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return s;
  const w = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  const thisYear = new Date().getFullYear();
  return y === thisYear ? `${m}월 ${d}일 (${w})` : `${y}년 ${m}월 ${d}일 (${w})`;
}

const digits = (s) => String(s || '').replace(/\D/g, '');

function fmtPhone(s) {
  const n = digits(s).slice(0, 11);
  if (n.startsWith('02')) {
    if (n.length <= 2) return n;
    if (n.length <= 5) return `${n.slice(0, 2)}-${n.slice(2)}`;
    if (n.length <= 9) return `${n.slice(0, 2)}-${n.slice(2, 5)}-${n.slice(5)}`;
    return `${n.slice(0, 2)}-${n.slice(2, 6)}-${n.slice(6, 10)}`;
  }
  if (n.length <= 3) return n;
  if (n.length <= 6) return `${n.slice(0, 3)}-${n.slice(3)}`;
  if (n.length <= 10) return `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`;
  return `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7)}`;
}

function fmtCard(s) {
  const t = String(s ?? '');
  // 종이 장부에서 옮긴 "(유효 01/28)", "(?)" 같은 글이 있으면 숫자만 남기지 않고 그대로 둔다
  if (/[()가-힣]/.test(t)) return t;
  return digits(t).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1-');
}

// 가격: 12000 → "12,000원"
const fmtMoney = (n) => (typeof n === 'number' && Number.isFinite(n) ? `${n.toLocaleString('ko-KR')}원` : '');
function fmtPriceInput(s) {
  const d = digits(s).replace(/^0+(?=\d)/, '').slice(0, 9);
  return d ? Number(d).toLocaleString('ko-KR') : '';
}

// 카드: 예전 주문은 card 한 칸(글자), 그다음은 cards 글자 목록, 지금은 cards [{ number, amount }]
function getCards(o) {
  const toObj = (c) => (typeof c === 'string' ? { number: c, amount: null } : { number: c.number || '', amount: typeof c.amount === 'number' ? c.amount : null });
  if (Array.isArray(o.cards)) return o.cards.map(toObj).filter((c) => c.number || c.amount != null);
  return o.card ? String(o.card).split(',').map((x) => x.trim()).filter(Boolean).map(toObj) : [];
}
const moneyValue = (s) => { const d = digits(s); return d ? Number(d) : null; };

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

// 한글 초성 검색: "ㅊㅇㅂ" → "천연비누"
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
function chosung(s) {
  return [...s].map((ch) => {
    const c = ch.charCodeAt(0) - 0xac00;
    return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch;
  }).join('');
}
const isChosungOnly = (q) => /^[ㄱ-ㅎ]+$/.test(q);

function nameMatches(name, query) {
  const q = norm(query);
  if (!q) return true;
  return isChosungOnly(q) ? chosung(norm(name)).includes(q) : norm(name).includes(q);
}

const splitProducts = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/* ---------------- 알림, 확인 창 ---------------- */

let toastTimer;
function toast(msg, ms = 2500) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

function confirmBox(msg, okText = '네', cancelText = '아니요') {
  return new Promise((resolve) => {
    const modal = $('#modal');
    $('#modal-msg').textContent = msg;
    $('#modal-ok').textContent = okText;
    $('#modal-cancel').textContent = cancelText;
    modal.hidden = false;
    $('#modal-ok').focus();
    const done = (v) => {
      modal.hidden = true;
      $('#modal-ok').onclick = $('#modal-cancel').onclick = modal.onclick = null;
      resolve(v);
    };
    $('#modal-ok').onclick = () => done(true);
    $('#modal-cancel').onclick = () => done(false);
    modal.onclick = (e) => { if (e.target === modal) done(false); };
  });
}

/* ---------------- 화면 전환 ---------------- */

function showView(name) {
  state.view = name;
  for (const v of ['loading', 'login', 'list', 'form', 'products', 'people']) {
    $(`#view-${v}`).hidden = v !== name;
  }
  const section = name === 'products' || name === 'people' ? name : (name === 'list' || name === 'form') ? 'list' : '';
  $$('.topnav-link').forEach((a) => {
    const on = a.dataset.nav === section;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  if (h === 'new') return { name: 'new' };
  if (h === 'products') return { name: 'products' };
  if (h === 'people') return { name: 'people' };
  if (h.startsWith('edit/')) return { name: 'edit', id: decodeURIComponent(h.slice(5)) };
  return { name: 'list' };
}

function go(hash) {
  state.inAppNav = true;
  if (location.hash === hash) route();
  else location.hash = hash;
}

// 적기 화면을 닫고 목록으로. 휴대폰 '뒤로' 버튼 기록에 적기 화면이 남지 않게 합니다.
function leaveForm() {
  if (state.inAppNav) history.back();
  else location.replace('#/list');
}

let suppressNextRoute = false;

window.addEventListener('hashchange', async () => {
  if (!$('#address-modal').hidden) closeAddressSearch();
  if (suppressNextRoute) { suppressNextRoute = false; return; }
  // 적던 내용이 있는데 뒤로가기 등으로 나가려 하면 한 번 물어봅니다.
  if (state.view === 'form' && state.formDirty && location.hash !== state.formHash) {
    const target = location.hash;
    suppressNextRoute = true;
    location.hash = state.formHash;
    const leave = await confirmBox('적은 내용이 아직 저장되지 않았습니다.\n저장하지 않고 나갈까요?', '나가기', '계속 적기');
    if (leave) {
      state.formDirty = false;
      location.hash = target || '#/list';
    }
    return;
  }
  route();
});

function route() {
  if (!state.store || state.view === 'login') return;
  if (!state.loaded) { showView('loading'); return; }
  const r = parseRoute();
  hideAc();
  if (r.name === 'new') openForm(null);
  else if (r.name === 'edit') {
    const order = state.orders.find((o) => o.id === r.id);
    if (order) openForm(order);
    else { toast('그 주문을 찾지 못했습니다'); go('#/list'); }
  } else if (r.name === 'people') {
    closeProductEdit();
    showView('people');
    renderPeople();
    window.scrollTo(0, 0);
  } else if (r.name === 'products') {
    closeProductEdit();
    showView('products');
    renderProducts();
    window.scrollTo(0, 0);
  } else {
    showView('list');
    renderList();
  }
}

/* ---------------- 목록 ---------------- */

function sortOrders(list) {
  return [...list].sort((a, b) =>
    (b.orderDate || '').localeCompare(a.orderDate || '') || (b.createdAt || 0) - (a.createdAt || 0)
  );
}

function matches(o, q) {
  if (!q) return true;
  const qd = digits(q);
  const text = `${o.name} ${o.product} ${o.address} ${o.note} ${o.seller || ''} ${o.channel || ''}`.toLowerCase();
  if (text.includes(q.toLowerCase())) return true;
  if (qd.length >= 3 && (digits(o.phone).includes(qd) || getCards(o).some((c) => digits(c.number).includes(qd)))) return true;
  return false;
}

function renderSellerFilter() {
  const opts = [['all', '모두'], ...SELLERS.map((s) => [s, s])];
  $('#seller-filter').innerHTML = opts.map(([v, label]) =>
    `<button type="button" class="choice-btn${state.sellerFilter === v ? ' on' : ''}" data-seller-filter="${esc(v)}" aria-pressed="${state.sellerFilter === v}">${esc(label)}</button>`
  ).join('');
  const layouts = [['cards', '크게'], ['rows', '목록']];
  $('#layout-choices').innerHTML = layouts.map(([v, label]) =>
    `<button type="button" class="choice-btn${state.layout === v ? ' on' : ''}" data-layout="${v}" aria-pressed="${state.layout === v}">${label}</button>`
  ).join('');
}

function setLayout(v) {
  state.layout = v === 'rows' ? 'rows' : 'cards';
  try { localStorage.setItem('pulip-list-layout', state.layout); } catch { /* 저장 못 해도 지금 화면은 바뀜 */ }
  renderList();
}

// 목록 보기용 짧은 날짜: 올해면 12/20, 아니면 25.12.20
function shortDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return s;
  return y === new Date().getFullYear() ? `${m}/${d}` : `${String(y).slice(-2)}.${m}.${d}`;
}

const ROWS_HEAD = `
  <div class="order-rows-head" aria-hidden="true">
    <span></span><span>주문일</span><span>성함</span><span>상품 · 메모</span><span>가격</span><span>전화</span><span>출고</span>
  </div>`;

function orderRow(o) {
  const shipped = Boolean(o.shipDate);
  const tags = [o.seller, o.channel].filter(Boolean).join(' · ');
  return `
    <article class="order order-row ${shipped ? 'shipped' : ''}" data-id="${esc(o.id)}" tabindex="0"
             aria-label="${esc(`${o.name} ${fmtDate(o.orderDate)} 주문 ${shipped ? '출고 완료' : '출고 전'}`)}">
      <span class="r-status status" title="${shipped ? '출고 완료' : '출고 전'}"><i aria-hidden="true"></i></span>
      <span class="r-date num" title="${esc(fmtDate(o.orderDate))} 주문">${esc(shortDate(o.orderDate))}</span>
      <span class="r-name"><b>${esc(o.name)}</b>${tags ? `<small>${esc(tags)}</small>` : ''}</span>
      <span class="r-product">${esc(o.product)}${o.note ? `<small>${esc(o.note)}</small>` : ''}</span>
      <span class="r-price num">${typeof o.price === 'number' ? esc(fmtMoney(o.price)) : ''}</span>
      <span class="r-phone num">${o.phone ? `<a href="tel:${esc(digits(o.phone))}" data-stop>${esc(o.phone)}</a>` : ''}</span>
      <span class="r-ship">${shipped
        ? `<span class="num">${esc(shortDate(o.shipDate))} 출고</span>`
        : `<button type="button" class="btn btn-outline btn-ship-mini" data-ship="${esc(o.id)}">출고</button>`}</span>
      ${o._pending ? '<span class="r-sync">올리는 중…</span>' : ''}
    </article>`;
}

function renderList() {
  renderSellerFilter();
  const q = state.query.trim();
  const found = state.orders.filter((o) =>
    matches(o, q) && (state.sellerFilter === 'all' || o.seller === state.sellerFilter)
  );
  const pending = found.filter((o) => !o.shipDate);
  const shipped = found.filter((o) => o.shipDate);
  $('#count-pending').textContent = pending.length;
  $('#count-shipped').textContent = shipped.length;
  $('#count-all').textContent = found.length;

  const shown = sortOrders(
    state.filter === 'pending' ? pending : state.filter === 'shipped' ? shipped : found
  );

  const rows = state.layout === 'rows';
  $('#order-list').classList.toggle('rows', rows);
  $('#order-list').innerHTML = rows
    ? (shown.length ? ROWS_HEAD + shown.map(orderRow).join('') : '')
    : shown.map(orderCard).join('');

  $('#list-today').textContent = `오늘 ${fmtDate(today())}`;
  const n = shown.length;
  const numHtml = `<span class="num">${n}</span>`;
  $('#list-heading').innerHTML = q
    ? `찾은 주문 ${numHtml}건`
    : state.filter === 'pending'
      ? (n ? `보내야 할 주문 ${numHtml}건` : '보낼 주문이 없어요')
      : state.filter === 'shipped' ? `보낸 주문 ${numHtml}건` : `전체 주문 ${numHtml}건`;

  const empty = $('#list-empty');
  if (shown.length) {
    empty.hidden = true;
  } else {
    empty.hidden = false;
    if (q || state.sellerFilter !== 'all') {
      empty.textContent = found.length
        ? '이 칸에는 해당하는 주문이 없습니다. 위의 다른 칸을 눌러 보세요.'
        : '해당하는 주문이 없습니다.';
    } else if (state.filter === 'pending') {
      empty.textContent = state.orders.length
        ? '보내야 할 주문이 없습니다. 모두 출고했어요! 👍'
        : '아직 적은 주문이 없습니다. 위의 "새 주문 적기"를 눌러 시작하세요.';
    } else {
      empty.textContent = '주문이 없습니다.';
    }
  }
}

function orderCard(o) {
  const shipped = Boolean(o.shipDate);
  const tails = getCards(o).filter((c) => c.number).map((c) =>
    `${esc(digits(c.number).slice(-4))}${c.amount != null ? `(${esc(fmtMoney(c.amount))})` : ''}`);
  const facts = [
    typeof o.price === 'number' ? ['가격', `<span class="num price">${esc(fmtMoney(o.price))}</span>`] : null,
    o.phone ? ['전화', `<a href="tel:${esc(digits(o.phone))}" data-stop>${esc(o.phone)}</a>`] : null,
    o.address ? ['주소', esc(o.address)] : null,
    tails.length ? ['카드', `${tails.length > 1 ? `${tails.length}장 · ` : ''}끝자리 <span class="num">${tails.join(', ')}</span>`] : null,
    shipped ? ['출고', esc(fmtDate(o.shipDate))] : null,
  ].filter(Boolean);
  const tags = [o.seller, o.channel ? `${o.channel} 주문` : ''].filter(Boolean);

  return `
    <article class="order ${shipped ? 'shipped' : ''}" data-id="${esc(o.id)}" tabindex="0">
      <div class="order-body">
      <div class="order-head">
        <span class="status"><i aria-hidden="true"></i>${shipped ? '출고 완료' : '출고 전'}</span>
        <span class="order-date">${esc(fmtDate(o.orderDate))} 주문</span>
      </div>
      <div class="order-title">
        <h3 class="order-name">${esc(o.name)}</h3>
        ${tags.length ? `<span class="order-tags">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</span>` : ''}
      </div>
      <p class="order-product">${esc(o.product)}</p>
      ${facts.length ? `<dl class="order-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
      ${o.note ? `<p class="order-note"><b>메모</b>${esc(o.note)}</p>` : ''}
      ${o._pending ? '<p class="order-sync">인터넷에 올리는 중…</p>' : ''}
      </div>
      ${shipped ? '' : `
        <button type="button" class="btn btn-outline btn-ship" data-ship="${esc(o.id)}">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          오늘 출고했어요
        </button>`}
    </article>`;
}

async function markShipped(id) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return;
  const t = today();
  const ok = await confirmBox(`${o.name} 님 주문을\n오늘(${fmtDate(t)}) 출고한 것으로 적을까요?`, '네, 출고했어요', '아니요');
  if (!ok) return;
  saveQuietly('orders', id, { shipDate: t });
  toast('출고 처리했습니다');
}

/* ---------------- 주문 적기·고치기 ---------------- */

const F = {
  name: '#f-name', phone: '#f-phone', address: '#f-address',
  orderDate: '#f-orderDate', note: '#f-note', shipDate: '#f-shipDate',
};

/* 주문 상품 칸: 여러 개. 저장할 때는 "상품1, 상품2" 한 줄로 합칩니다. */
function renderProductInputs(names, focusIndex = -1) {
  hideAc();
  ac.input = null;
  // 자동완성 목록이 칸 안에 들어가 있으면 같이 지워지지 않게 밖으로 빼 둡니다.
  const acList = $('#product-ac');
  if (acList && acList.closest('#product-rows')) $('.g-product').appendChild(acList);
  const list = names.length ? names : [''];
  const multi = list.length > 1;
  $('#product-rows').innerHTML = list.map((n, i) => `
    <div class="product-input-row">
      <div class="ac">
        <input type="text" class="f-product" autocomplete="off" value="${esc(n)}"
               role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="product-ac"
               aria-label="주문 상품 ${i + 1}"${i === 0 ? ' id="f-product"' : ''}>
      </div>
      ${multi ? `<button type="button" class="btn-x" data-drop-product="${i}" aria-label="상품 ${i + 1} 빼기">✕</button>` : ''}
    </div>`).join('');
  if (focusIndex >= 0) $$('.f-product')[Math.min(focusIndex, list.length - 1)].focus();
}

const productRowsValue = () => $$('#product-rows .f-product').map((el) => el.value);
// 한 칸에 쉼표로 여러 개를 적어도 나눠서 셉니다.
const readProducts = () => productRowsValue().flatMap(splitProducts);

function addProductInput() {
  const vals = productRowsValue();
  // 비어 있는 칸이 있으면 새로 만들지 않고 그 칸으로
  const empty = vals.findIndex((v) => !v.trim());
  if (empty >= 0) { $$('.f-product')[empty].focus(); return; }
  renderProductInputs([...vals, ''], vals.length);
  state.formDirty = true;
}

function dropProductInput(i) {
  const vals = productRowsValue();
  vals.splice(i, 1);
  renderProductInputs(vals);
  state.formDirty = true;
  updateAutoPrice();
}

/* 카드번호 칸: 여러 장. 2장 이상이면 카드마다 결제 금액 칸이 생깁니다. */
function renderCardInputs(cards) {
  const list = cards.length ? cards : [{ number: '', amount: null }];
  const multi = list.length > 1;
  $('#form-order').classList.toggle('multi-cards', multi);   // PC: 카드가 여러 장이면 카드 줄을 따로
  $('#card-list').innerHTML = list.map((c, i) => `
    <div class="card-row${multi ? ' multi' : ''}">
      <input type="text" class="f-card" inputmode="numeric" autocomplete="off" placeholder="0000-0000-0000-0000"
             value="${esc(fmtCard(c.number))}" aria-label="카드번호 ${i + 1}">
      ${multi ? `<button type="button" class="btn-x" data-remove-card="${i}" aria-label="카드 ${i + 1} 빼기">✕</button>
      <label class="card-amount">
        <span>카드 ${i + 1} 결제 금액</span>
        <span class="money">
          <input type="text" class="f-card-amount" inputmode="numeric" autocomplete="off" placeholder="0"
                 value="${c.amount != null ? esc(c.amount.toLocaleString('ko-KR')) : ''}">
          <span class="money-unit" aria-hidden="true">원</span>
        </span>
      </label>` : ''}
    </div>`).join('');
  updateCardSum();
}

function cardRowsValue() {
  return $$('#card-list .card-row').map((row) => ({
    number: row.querySelector('.f-card').value.trim(),
    amount: row.querySelector('.f-card-amount') ? moneyValue(row.querySelector('.f-card-amount').value) : null,
  }));
}
const readCards = () => cardRowsValue().filter((c) => c.number || c.amount != null);

// 카드가 2장 이상이면 카드 금액 합계와 주문 가격을 비교해서 보여 줍니다.
function updateCardSum() {
  const el = $('#card-sum');
  const rows = cardRowsValue();
  if (rows.length < 2) { el.hidden = true; return; }
  const sum = rows.reduce((t, c) => t + (c.amount || 0), 0);
  const price = moneyValue($('#f-price').value);
  let text = `카드 금액 합계 ${fmtMoney(sum)}`;
  let warn = false;
  if (price != null && sum !== price) {
    text += ` · 주문 가격(${fmtMoney(price)})과 ${fmtMoney(Math.abs(price - sum))} ${sum < price ? '모자람' : '넘음'}`;
    warn = true;
  } else if (price != null) {
    text += ' · 주문 가격과 같음 ✓';
  }
  el.textContent = text;
  el.classList.toggle('warn', warn);
  el.hidden = false;
}

function addCardInput() {
  renderCardInputs([...cardRowsValue(), { number: '', amount: null }]);
  const inputs = $$('.f-card');
  inputs[inputs.length - 1].focus();
  state.formDirty = true;
}

function removeCardInput(i) {
  const cards = cardRowsValue();
  cards.splice(i, 1);
  renderCardInputs(cards);
  state.formDirty = true;
}

/* 주문 가격: 등록된 상품 가격으로 자동 채우기 (직접 고치면 그때부터는 손대지 않음) */
function productPriceSum() {
  let sum = 0;
  let found = 0;
  for (const part of readProducts()) {
    const p = state.products.find((x) => norm(x.name) === norm(part));
    if (p && typeof p.price === 'number') { sum += p.price; found += 1; }
  }
  return found ? sum : null;
}

function updateAutoPrice() {
  const priceInput = $('#f-price');
  if (!state.priceAuto && priceInput.value) return;   // 직접 적은 가격은 그대로
  const sum = productPriceSum();
  if (sum != null) {
    priceInput.value = sum.toLocaleString('ko-KR');
    state.priceAuto = true;
  } else if (state.priceAuto) {
    priceInput.value = '';
    state.priceAuto = false;
  }
  $('#price-auto').hidden = !state.priceAuto;
  updateCardSum();
}

const LAST_SELLER = 'jumun-last-seller';
// 예전 오타 '아트리더'로 저장된 주문도 '아트레더'로 보이게
const OLD_SELLER_NAMES = { '아트리더': '아트레더' };
const fixSellerName = (o) => (OLD_SELLER_NAMES[o.seller] ? { ...o, seller: OLD_SELLER_NAMES[o.seller] } : o);
const LAST_CHANNEL = 'jumun-last-channel';

function renderChoices(container, name, values) {
  container.innerHTML = values.map((v) =>
    `<label class="choice"><input type="radio" name="${name}" value="${esc(v)}"><span>${esc(v)}</span></label>`
  ).join('');
}

const getChoice = (name) => (document.querySelector(`input[name="${name}"]:checked`) || {}).value || '';
function setChoice(name, value) {
  $$(`input[name="${name}"]`).forEach((r) => { r.checked = r.value === value; });
}

function autogrow(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
}

function updateShipToggle() {
  $('#btn-ship-toggle').textContent = $(F.shipDate).value ? '지우기' : '오늘';
}

function openForm(order) {
  state.editingId = order ? order.id : null;
  state.formHash = location.hash;
  state.formDirty = false;
  $('#form-title').textContent = order ? `${order.name} 님 주문 고치기` : '새 주문 적기';
  for (const [key, sel] of Object.entries(F)) {
    $(sel).value = order ? (order[key] || '') : '';
    $(sel).classList.remove('invalid');
  }
  $('#f-price').value = order && typeof order.price === 'number' ? fmtPriceInput(String(order.price)) : '';
  state.priceAuto = false;
  $('#price-auto').hidden = true;
  renderCardInputs(order ? getCards(order) : []);
  renderProductInputs(order ? splitProducts(order.product) : []);
  if (order) {
    setChoice('seller', order.seller || '');
    setChoice('channel', order.channel || '');
  } else {
    $(F.orderDate).value = today();
    // 새 주문은 이 기기에서 마지막으로 고른 주문처·주문 방법을 미리 골라 둡니다.
    const last = localStorage.getItem(LAST_SELLER) || '';
    setChoice('seller', OLD_SELLER_NAMES[last] || last);
    setChoice('channel', localStorage.getItem(LAST_CHANNEL) || '');
  }
  $$('.choice-group').forEach((g) => g.classList.remove('invalid'));
  $('#btn-delete').hidden = !order;
  $('#form-error').hidden = true;
  $('#customer-suggest').hidden = true;
  updateShipToggle();
  showView('form');
  $$('#form-order .autogrow').forEach(autogrow);
  window.scrollTo(0, 0);
  if (!order && window.matchMedia('(min-width: 760px)').matches) $(F.name).focus();
}

function readForm() {
  const data = {};
  for (const [key, sel] of Object.entries(F)) data[key] = $(sel).value.trim();
  data.product = readProducts().join(', ');
  data.cards = readCards();
  data.card = data.cards.map((c) => c.number).filter(Boolean).join(', ');
  const price = digits($('#f-price').value);
  data.price = price ? Number(price) : null;
  data.seller = getChoice('seller');
  data.channel = getChoice('channel');
  return data;
}

function validate(data) {
  const missing = [];
  if (!data.seller) missing.push(['seller', '주문처']);
  if (!data.channel) missing.push(['channel', '주문 방법']);
  if (!data.name) missing.push(['name', '성함']);
  if (!data.orderDate) missing.push(['orderDate', '주문 날짜']);
  if (!data.product) missing.push(['product', '주문 상품']);
  for (const sel of Object.values(F)) $(sel).classList.remove('invalid');
  $$('.choice-group').forEach((g) => g.classList.remove('invalid'));
  if (!missing.length) return true;
  for (const [key] of missing) {
    if (key === 'seller' || key === 'channel') $(`.g-${key}`).classList.add('invalid');
    else if (key === 'product') $('.f-product').classList.add('invalid');
    else $(F[key]).classList.add('invalid');
  }
  const err = $('#form-error');
  err.textContent = `${missing.map((m) => m[1]).join(', ')}을(를) 적어 주세요.`;
  err.hidden = false;
  const first = missing[0][0];
  const target = (first === 'seller' || first === 'channel')
    ? document.querySelector(`input[name="${first}"]`)
    : first === 'product' ? $('.f-product') : $(F[first]);
  target.focus();
  return false;
}

function saveQuietly(col, id, data) {
  // 인터넷이 끊겨도 기다리지 않고 바로 다음으로 넘어갑니다. 연결되면 자동으로 올라갑니다.
  state.store.save(col, id, data).catch((err) => {
    console.error(err);
    toast(errorText(err, '저장하지 못했습니다'), 6000);
  });
}

function onSubmit(e) {
  e.preventDefault();
  hideAc();
  const data = readForm();
  if (!validate(data)) return;
  let id = state.editingId;
  if (!id) {
    id = state.store.newId('orders');
    data.createdAt = Date.now();
  }
  localStorage.setItem(LAST_SELLER, data.seller);
  localStorage.setItem(LAST_CHANNEL, data.channel);
  saveQuietly('orders', id, data);
  state.formDirty = false;
  toast('저장했습니다 ✓');
  // 새 주문은 "출고 전" 칸에서 바로 보이도록
  if (!state.editingId) setFilter(data.shipDate ? 'shipped' : 'pending');
  state.query = '';
  $('#search').value = '';
  leaveForm();
}

async function onDelete() {
  const o = state.orders.find((x) => x.id === state.editingId);
  if (!o) return;
  const ok = await confirmBox(`${o.name} 님의 이 주문을 지울까요?\n지우면 되살릴 수 없습니다.`, '지우기', '그만두기');
  if (!ok) return;
  state.store.remove('orders', o.id).catch((err) => toast(errorText(err, '지우지 못했습니다'), 6000));
  state.formDirty = false;
  toast('지웠습니다');
  leaveForm();
}

/* 이전에 주문하신 분이면 전화번호·주소·카드번호를 한 번에 채웁니다. */
function customers() {
  const map = new Map();
  for (const o of sortOrders(state.orders)) {
    const key = `${o.name}|${digits(o.phone)}`;
    if (!map.has(key)) map.set(key, o);
  }
  return [...map.values()];
}

function renderCustomerSuggest() {
  const box = $('#customer-suggest');
  if (state.editingId) { box.hidden = true; return; }
  const name = $(F.name).value.trim();
  const phone = digits($(F.phone).value);
  if (!name && phone.length < 4) { box.hidden = true; return; }

  const list = customers().filter((c) =>
    (name && (c.name || '').includes(name)) || (phone.length >= 4 && digits(c.phone).includes(phone))
  ).filter((c) => !(c.name === name && digits(c.phone) === phone && phone)) // 이미 채운 분은 빼기
   .slice(0, 3);

  if (!list.length) { box.hidden = true; return; }
  box.innerHTML = `<p class="suggest-title">전에 주문하신 분인가요? 누르면 정보가 채워집니다.</p>` +
    list.map((c) => `
      <button type="button" class="suggest-item" data-customer="${esc(c.id)}">
        <b>${esc(c.name)}</b> ${c.phone ? esc(c.phone) : ''}
        ${c.address ? `<span>${esc(c.address)}</span>` : ''}
      </button>`).join('');
  box.hidden = false;
}

function fillCustomer(id) {
  const c = state.orders.find((o) => o.id === id);
  if (!c) return;
  $(F.name).value = c.name || '';
  $(F.phone).value = c.phone || '';
  $(F.address).value = c.address || '';
  // 카드번호만 가져오고, 카드별 금액은 주문마다 다르므로 비워 둡니다.
  renderCardInputs(getCards(c).filter((x) => x.number).map((x) => ({ number: x.number, amount: null })));
  autogrow($(F.address));
  state.formDirty = true;
  $('#customer-suggest').hidden = true;
  toast('이전 정보를 채웠습니다. 바뀐 것이 있으면 고쳐 주세요.', 3500);
  $('.f-product').focus();
}

/* ---------------- 상품 이름 자동완성 ---------------- */

const ac = { items: [], active: -1, input: null };   // input: 지금 자동완성을 보여 주는 상품 칸

function productUsage() {
  const m = new Map();
  for (const o of state.orders) for (const p of splitProducts(o.product)) m.set(norm(p), (m.get(norm(p)) || 0) + 1);
  return m;
}

// 한 칸에 쉼표로 여러 개를 적은 경우에도 지금 적고 있는 마지막 조각만 찾습니다.
function productSegment() {
  const v = ac.input ? ac.input.value : '';
  const i = v.lastIndexOf(',');
  return i < 0
    ? { prefix: '', seg: v.trim() }
    : { prefix: `${v.slice(0, i).trim()}, `, seg: v.slice(i + 1).trim() };
}

function highlight(name, seg) {
  if (!seg || isChosungOnly(norm(seg))) return esc(name);
  const i = name.toLowerCase().indexOf(seg.toLowerCase());
  if (i < 0) return esc(name);
  return `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, i + seg.length))}</mark>${esc(name.slice(i + seg.length))}`;
}

function renderAc() {
  const input = ac.input;
  const list = $('#product-ac');
  if (!input) return;
  // 목록을 지금 칸 바로 아래로 옮깁니다.
  if (list.parentElement !== input.parentElement) input.parentElement.appendChild(list);
  const { seg } = productSegment();
  const usage = productUsage();
  const names = state.products.map((p) => p.name);
  const q = norm(seg);

  let found = names.filter((n) => nameMatches(n, seg));
  found.sort((a, b) =>
    (q ? (norm(a).startsWith(q) ? 0 : 1) - (norm(b).startsWith(q) ? 0 : 1) : 0)
    || (usage.get(norm(b)) || 0) - (usage.get(norm(a)) || 0)
    || byName(a, b));
  found = found.slice(0, 6);

  ac.items = found.map((name) => ({ type: 'pick', name }));
  const exact = names.some((n) => norm(n) === q);
  if (seg.length >= 2 && !exact && !isChosungOnly(q)) ac.items.push({ type: 'add', name: seg });
  // 미리 골라 두는 것은 등록된 상품만 (Enter 한 번에 새 상품이 실수로 등록되지 않게)
  ac.active = seg && ac.items.length && ac.items[0].type === 'pick' ? 0 : -1;

  let html = '';
  if (!names.length && !seg) {
    html = '<li class="ac-empty">등록된 상품이 없습니다. 위 메뉴의 "상품"에서 등록하면 여기 나옵니다.</li>';
  } else {
    const byName = (n) => state.products.find((p) => p.name === n);
    const withThumbs = ac.items.some((it) => it.type === 'pick' && byName(it.name)?.photoVersion);
    html = ac.items.map((it, i) => it.type === 'pick'
      ? `<li role="option" id="ac-${i}" class="ac-item" data-ac="${i}">${withThumbs ? `<span class="ac-thumb">${photoImg(byName(it.name))}</span>` : ''}<span class="ac-name">${highlight(it.name, seg)}</span>${typeof byName(it.name)?.price === 'number' ? `<span class="ac-price">${esc(fmtMoney(byName(it.name).price))}</span>` : ''}</li>`
      : `<li role="option" id="ac-${i}" class="ac-item ac-add" data-ac="${i}">＋ "${esc(it.name)}" 새 상품으로 등록하고 넣기</li>`
    ).join('');
    if (!ac.items.length) { hideAc(); return; }
    if (!seg) html = `<li class="ac-head">자주 쓰는 상품</li>${html}`;
  }
  list.innerHTML = html;
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  paintAcActive();
  hydratePhotos(list);
}

function paintAcActive() {
  $$('#product-ac .ac-item').forEach((li) => {
    const on = Number(li.dataset.ac) === ac.active;
    li.classList.toggle('active', on);
    li.setAttribute('aria-selected', on);
  });
  const input = ac.input;
  if (!input) return;
  if (ac.active >= 0) input.setAttribute('aria-activedescendant', `ac-${ac.active}`);
  else input.removeAttribute('aria-activedescendant');
}

function hideAc() {
  const list = $('#product-ac');
  if (!list) return;
  list.hidden = true;
  ac.items = [];
  ac.active = -1;
  $$('.f-product').forEach((el) => {
    el.setAttribute('aria-expanded', 'false');
    el.removeAttribute('aria-activedescendant');
  });
}

function chooseAc(i) {
  const it = ac.items[i];
  const input = ac.input;
  if (!it || !input) return;
  const { prefix } = productSegment();
  if (it.type === 'add') {
    addProduct(it.name);
    toast(`"${it.name}"을(를) 상품으로 등록했습니다`);
  }
  input.value = prefix + it.name;
  input.classList.remove('invalid');
  state.formDirty = true;
  hideAc();
  updateAutoPrice();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function onProductKey(e) {
  const open = !$('#product-ac').hidden && ac.items.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!open) { renderAc(); e.preventDefault(); return; }
    const d = e.key === 'ArrowDown' ? 1 : -1;
    ac.active = (ac.active + d + ac.items.length) % ac.items.length;
    paintAcActive();
    e.preventDefault();
  } else if (e.key === 'Enter') {
    // 상품 칸에서 Enter 는 저장이 아니라 고르기
    e.preventDefault();
    if (open && ac.active >= 0) chooseAc(ac.active);
    else hideAc();
  } else if (e.key === 'Escape') {
    if (open) { hideAc(); e.stopPropagation(); }
  }
}

/* ---------------- 상품 사진 ---------------- */
// 사진은 앱에서 긴 쪽 640px 의 JPG 로 줄여서 Firestore 에 글자(dataURL) 형태로 저장합니다.
// (Firebase 사진 저장소는 유료 요금제가 필요해서 쓰지 않음)

const photoCache = new Map(); // 상품 id → { ver, url }

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 열 수 없음')); };
    img.src = url;
  });
}

async function compressImage(file, max = 640) {
  const img = await loadImage(file);
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  let q = 0.82;
  let url = canvas.toDataURL('image/jpeg', q);
  while (url.length > 300000 && q > 0.45) { q -= 0.1; url = canvas.toDataURL('image/jpeg', q); }
  return url;
}

async function getPhotoUrl(pid, ver) {
  const c = photoCache.get(pid);
  if (c && c.ver === ver) return c.url;
  try {
    let r = await state.store.getOne('productPhotos', pid);
    if (!r || r.version !== ver) r = await state.store.getOne('productPhotos', pid, { fresh: true });
    if (r && r.dataUrl) {
      photoCache.set(pid, { ver: r.version, url: r.dataUrl });
      return r.dataUrl;
    }
  } catch (e) {
    console.warn('사진을 불러오지 못했습니다', e);
  }
  return null;
}

// 화면에 그려진 <img data-photo> 에 사진을 채웁니다.
function hydratePhotos(root) {
  root.querySelectorAll('img[data-photo]').forEach(async (img) => {
    const url = await getPhotoUrl(img.dataset.photo, Number(img.dataset.ver));
    if (url && img.isConnected) { img.src = url; img.hidden = false; }
  });
}

function photoImg(p) {
  return p && p.photoVersion
    ? `<img data-photo="${esc(p.id)}" data-ver="${esc(p.photoVersion)}" alt="" hidden>`
    : '';
}

function pickPhoto(target) {
  state.photoTarget = target;
  const f = $('#photo-file');
  f.value = '';
  f.click();
}

async function onPhotoFile(e) {
  const file = e.target.files && e.target.files[0];
  const target = state.photoTarget;
  state.photoTarget = null;
  if (!file || !target) return;
  let url;
  try {
    url = await compressImage(file);
  } catch {
    toast('이 사진은 열 수 없습니다. 다른 사진(JPG, PNG)으로 해 주세요.', 4500);
    return;
  }
  if (target === 'new') setNewPhoto(url);
  else setProductPhoto(target, url);
}

function setNewPhoto(url) {
  state.newPhoto = url;
  const img = $('#p-photo-preview');
  img.src = url || '';
  img.hidden = !url;
  $('#p-photo-btn .thumb-empty').hidden = Boolean(url);
  $('#p-photo-clear').hidden = !url;
  $('#p-photo-help-text').textContent = url
    ? '사진을 넣었어요. 이름을 적고 "등록하기"를 누르세요.'
    : '사진은 넣지 않아도 됩니다. 왼쪽 네모를 누르면 찍거나 고를 수 있어요.';
}

function setProductPhoto(pid, url) {
  const p = state.products.find((x) => x.id === pid);
  if (!p) return;
  const ver = Date.now();
  photoCache.set(pid, { ver, url });
  p.photoVersion = ver;
  saveQuietly('productPhotos', pid, { dataUrl: url, version: ver });
  saveQuietly('products', pid, { photoVersion: ver });
  if (state.viewerPid === pid) $('#photo-big').src = url;
  if (state.view === 'products') renderProducts();
  refreshProductEditPhoto();
  toast('사진을 넣었습니다 ✓');
}

async function removeProductPhoto(pid) {
  const p = state.products.find((x) => x.id === pid);
  if (!p) return;
  closePhotoViewer();
  const ok = await confirmBox(`"${p.name}" 사진을 뺄까요?`, '사진 빼기', '그만두기');
  if (!ok) return;
  p.photoVersion = null;
  photoCache.delete(pid);
  state.store.remove('productPhotos', pid).catch((err) => console.warn(err));
  saveQuietly('products', pid, { photoVersion: null });
  renderProducts();
  refreshProductEditPhoto();
  toast('사진을 뺐습니다');
}

async function openPhotoViewer(pid) {
  const p = state.products.find((x) => x.id === pid);
  if (!p) return;
  if (!p.photoVersion) { pickPhoto(pid); return; }   // 사진이 없으면 바로 고르기
  state.viewerPid = pid;
  $('#photo-title').textContent = p.name;
  const big = $('#photo-big');
  big.removeAttribute('src');
  $('#photo-modal').hidden = false;
  $('#photo-close').focus();
  const url = await getPhotoUrl(pid, p.photoVersion);
  if (url && state.viewerPid === pid) big.src = url;
}

function closePhotoViewer() {
  state.viewerPid = null;
  $('#photo-modal').hidden = true;
}

/* ---------------- 상품 관리 ---------------- */

function findProduct(name, exceptId) {
  return state.products.find((p) => p.id !== exceptId && norm(p.name) === norm(name));
}

function addProduct(name, photoUrl = null, price = null) {
  const clean = name.trim();
  if (!clean || findProduct(clean)) return false;
  const id = state.store.newId('products');
  const doc = { name: clean, createdAt: Date.now(), photoVersion: null, price };
  if (photoUrl) {
    doc.photoVersion = Date.now();
    photoCache.set(id, { ver: doc.photoVersion, url: photoUrl });
    saveQuietly('productPhotos', id, { dataUrl: photoUrl, version: doc.photoVersion });
  }
  // 화면에 바로 보이도록 먼저 넣어 두고, 저장소에서 다시 받으면 덮어씁니다.
  state.products = [...state.products, { id, ...doc }];
  saveQuietly('products', id, doc);
  return true;
}

function unregisteredFromOrders() {
  const seen = new Map();
  for (const o of state.orders) {
    for (const p of splitProducts(o.product)) {
      if (p.length > 60 || findProduct(p)) continue;
      if (!seen.has(norm(p))) seen.set(norm(p), p);
    }
  }
  return [...seen.values()];
}

function renderProducts() {
  const q = $('#p-name').value.trim();
  const usage = productUsage();
  const all = [...state.products].sort((a, b) => byName(a.name, b.name));
  const shown = q ? all.filter((p) => nameMatches(p.name, q)) : all;

  $('#products-heading').innerHTML = q
    ? `비슷한 상품 <span class="num">${shown.length}</span>개`
    : `등록된 상품 <span class="num">${all.length}</span>개`;

  const exact = q && findProduct(q);
  const msg = $('#p-msg');
  msg.hidden = !exact;
  msg.textContent = exact ? '같은 이름의 상품이 이미 있어요.' : '';
  $('#btn-add-product').disabled = !q || Boolean(exact);

  $('#product-list').innerHTML = shown.map((p) => {
    const used = usage.get(norm(p.name)) || 0;
    return `
      <li class="product-row" data-pid="${esc(p.id)}">
        <button type="button" class="thumb" data-p-photo="${esc(p.id)}"
                aria-label="${esc(p.name)} ${p.photoVersion ? '사진 크게 보기' : '사진 넣기'}">
          ${p.photoVersion ? photoImg(p) : '<span class="thumb-empty">＋<br>사진</span>'}
        </button>
        <div class="product-main">
          <span class="product-name">${highlight(p.name, q)}</span>
          <span class="product-usage">${typeof p.price === 'number' ? `<b class="num">${esc(fmtMoney(p.price))}</b> · ` : ''}${used ? `주문 <span class="num">${used}</span>건` : '아직 주문 없음'}</span>
        </div>
        <div class="product-actions">
          <button type="button" class="btn btn-quiet btn-mini" data-p-edit="${esc(p.id)}">고치기</button>
          <button type="button" class="btn btn-quiet btn-mini btn-del" data-p-del="${esc(p.id)}">지우기</button>
        </div>
      </li>`;
  }).join('');

  const empty = $('#products-empty');
  empty.hidden = shown.length > 0;
  empty.textContent = all.length
    ? '비슷한 상품이 없습니다. "등록하기"를 누르면 새로 등록됩니다.'
    : '아직 등록한 상품이 없습니다. 위 칸에 이름을 적고 "등록하기"를 누르세요.';

  const missing = unregisteredFromOrders();
  $('#product-import').hidden = !missing.length || Boolean(q);
  $('#product-import-text').textContent =
    `지금까지 주문에 적힌 상품 중 아직 등록하지 않은 것이 ${missing.length}개 있어요.`;

  hydratePhotos($('#product-list'));
}

function onAddProduct(e) {
  e.preventDefault();
  const input = $('#p-name');
  const name = input.value.trim();
  if (!name) { input.focus(); return; }
  if (findProduct(name)) { renderProducts(); return; }
  addProduct(name, state.newPhoto, moneyValue($('#p-price').value));
  input.value = '';
  $('#p-price').value = '';
  setNewPhoto(null);
  renderProducts();
  toast(`"${name}" 등록했습니다 ✓`);
  input.focus();
}

// 이름 순서: 가방1, 가방2, … 가방10 처럼 숫자는 크기대로
const nameCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => nameCollator.compare(a, b);

/* 상품 고치기 창 */
function openProductEdit(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  state.editingProductId = id;
  $('#pe-name').value = p.name;
  $('#pe-price').value = typeof p.price === 'number' ? p.price.toLocaleString('ko-KR') : '';
  $('#pe-error').hidden = true;
  refreshProductEditPhoto();
  $('#product-modal').hidden = false;
  const input = $('#pe-name');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function closeProductEdit() {
  state.editingProductId = null;
  $('#product-modal').hidden = true;
}

// 창 안의 사진 네모를 지금 상태에 맞춥니다 (사진을 넣거나 뺀 뒤에도 부름)
async function refreshProductEditPhoto() {
  const id = state.editingProductId;
  const p = id && state.products.find((x) => x.id === id);
  if (!p) return;
  const img = $('#pe-photo-img');
  const has = Boolean(p.photoVersion);
  $('#pe-photo .thumb-empty').hidden = has;
  $('#pe-photo-remove').hidden = !has;
  $('#pe-photo-pick').textContent = has ? '사진 바꾸기' : '사진 넣기';
  img.hidden = !has;
  img.removeAttribute('src');
  if (has) {
    const url = await getPhotoUrl(id, p.photoVersion);
    if (url && state.editingProductId === id) img.src = url;
  }
}

function saveProductEdit(e) {
  if (e) e.preventDefault();
  const id = state.editingProductId;
  const p = state.products.find((x) => x.id === id);
  if (!p) { closeProductEdit(); return; }
  const name = $('#pe-name').value.trim();
  const err = $('#pe-error');
  const fail = (msg) => { err.textContent = msg; err.hidden = false; $('#pe-name').focus(); };
  if (!name) { fail('상품 이름을 적어 주세요.'); return; }
  if (findProduct(name, id)) { fail('같은 이름의 상품이 이미 있어요.'); return; }
  const price = moneyValue($('#pe-price').value);
  p.name = name;
  p.price = price;
  saveQuietly('products', id, { name, price });
  closeProductEdit();
  renderProducts();
  toast('고쳤습니다 ✓');
}

async function deleteProduct(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  const ok = await confirmBox(`"${p.name}" 상품을 지울까요?\n이미 적은 주문에는 그대로 남습니다.`, '지우기', '그만두기');
  if (!ok) return;
  state.products = state.products.filter((x) => x.id !== id);
  state.store.remove('products', id).catch((err) => toast(errorText(err, '지우지 못했습니다'), 6000));
  if (p.photoVersion) {
    photoCache.delete(id);
    state.store.remove('productPhotos', id).catch((err) => console.warn(err));
  }
  renderProducts();
  toast('지웠습니다');
}

async function importProducts() {
  const missing = unregisteredFromOrders();
  if (!missing.length) return;
  const ok = await confirmBox(`주문에 적힌 상품 ${missing.length}개를\n상품 목록에 등록할까요?`, '등록하기', '그만두기');
  if (!ok) return;
  let n = 0;
  for (const name of missing) if (addProduct(name)) n += 1;
  renderProducts();
  toast(`${n}개 등록했습니다 ✓`);
}

/* ---------------- 도로명 주소 찾기 (카카오 우편번호 서비스, 무료·키 없음) ---------------- */

const POSTCODE_SRC = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
let postcodeLoading = null;

function loadPostcode() {
  const ready = () => (window.kakao && window.kakao.Postcode) || (window.daum && window.daum.Postcode);
  if (ready()) return Promise.resolve(ready());
  if (!postcodeLoading) {
    postcodeLoading = new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = POSTCODE_SRC;
      sc.async = true;
      sc.onload = () => (ready() ? resolve(ready()) : reject(new Error('Postcode 없음')));
      sc.onerror = () => { postcodeLoading = null; sc.remove(); reject(new Error('불러오기 실패')); };
      document.head.appendChild(sc);
    });
  }
  return postcodeLoading;
}

async function openAddressSearch() {
  if (!navigator.onLine) { toast('인터넷이 연결되어야 주소를 찾을 수 있습니다', 3500); return; }
  const btn = $('#btn-find-address');
  btn.disabled = true;
  let Postcode;
  try {
    Postcode = await loadPostcode();
  } catch (e) {
    console.error(e);
    toast('주소 찾기를 열지 못했습니다. 인터넷 연결을 확인해 주세요.', 4000);
    return;
  } finally {
    btn.disabled = false;
  }
  const frame = $('#address-frame');
  frame.innerHTML = '';
  $('#address-modal').hidden = false;
  new Postcode({
    width: '100%',
    height: '100%',
    theme: { emphTextColor: '#1f47e0', outlineColor: '#e0e0df' },
    oncomplete: (data) => {
      fillAddress(data);
      closeAddressSearch();
    },
  }).embed(frame, { autoClose: false });
}

function closeAddressSearch() {
  $('#address-modal').hidden = true;
  $('#address-frame').innerHTML = '';
}

// 고른 주소를 "(우편번호) 도로명 주소 (동, 건물 이름)" 으로 채우고, 나머지 주소를 이어 적게 합니다.
function fillAddress(data) {
  const road = data.roadAddress || data.autoRoadAddress || data.address || data.jibunAddress || '';
  const extra = [];
  if (data.bname && /[동로가]$/.test(data.bname)) extra.push(data.bname);
  if (data.buildingName && !extra.includes(data.buildingName)) extra.push(data.buildingName);
  const line = `${data.zonecode ? `(${data.zonecode}) ` : ''}${road}${extra.length ? ` (${extra.join(', ')})` : ''}`;
  const el = $(F.address);
  el.value = `${line} `;
  el.classList.remove('invalid');
  autogrow(el);
  state.formDirty = true;
  toast('동·호수 같은 나머지 주소를 이어서 적어 주세요.', 4000);
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

/* ---------------- 엑셀(CSV) 내려받기 ---------------- */

function exportCsv() {
  if (!state.orders.length) { toast('내려받을 주문이 없습니다'); return; }
  const cols = [
    ['주문 날짜', (o) => o.orderDate], ['주문처', (o) => o.seller], ['주문 방법', (o) => o.channel],
    ['성함', (o) => o.name], ['전화번호', (o) => o.phone], ['주소', (o) => o.address],
    ['문화누리 카드번호(결제 금액)', (o) => getCards(o).map((c) => `${c.number}${c.amount != null ? ` (${fmtMoney(c.amount)})` : ''}`).join(', ')], ['주문 상품', (o) => o.product],
    ['주문 가격(원)', (o) => (typeof o.price === 'number' ? o.price : '')],
    ['특이사항', (o) => o.note], ['출고 날짜', (o) => o.shipDate],
  ];
  const cell = (v) => {
    if (typeof v === 'number') return String(v);   // 가격은 숫자 그대로 → 엑셀에서 합계 가능
    let s = String(v ?? '');
    if (/^[=+@]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [cols.map((c) => cell(c[0])).join(',')];
  const list = [...state.orders].sort((a, b) => (a.orderDate || '').localeCompare(b.orderDate || ''));
  for (const o of list) rows.push(cols.map(([, f]) => cell(f(o))).join(','));
  const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `주문장부_${today()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('파일을 내려받았습니다');
}

/* ---------------- 파일(CSV)로 주문 넣기 ----------------
   "엑셀 파일로 내려받기"로 받은 파일과 같은 모양이면 그대로 넣을 수 있습니다. */

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// 2026-12-11, 2026.12.11, 2026/12/11, 2026년 12월 11일 → 2026-12-11
function normDate(s) {
  const m = String(s || '').trim().match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?$/);
  if (!m) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// "1111-2222 (30,000원), 3333-4444" → [{number, amount}]
function parseCardsCell(s) {
  return String(s || '').split(/,(?![^()]*\))/).map((part) => {
    const m = part.trim().match(/^(.*?)\s*(?:\(\s*([\d,]+)\s*원?\s*\))?$/);
    const number = (m ? m[1] : part).trim();
    const amount = m && m[2] ? moneyValue(m[2]) : null;
    return { number, amount };
  }).filter((c) => c.number || c.amount != null);
}

const orderKey = (o) => [o.orderDate, norm(o.name), digits(o.phone || ''), norm(o.product)].join('|');

async function readCsvFile(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  // 엑셀에서 고쳐서 저장하면 한글이 EUC-KR 로 바뀌는 일이 있어 다시 읽어 봅니다.
  if (text.includes('\uFFFD')) {
    try { text = new TextDecoder('euc-kr').decode(buf); } catch { /* 그대로 */ }
  }
  return text.replace(/^\uFEFF/, '');
}

async function onImportFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let rows;
  try { rows = parseCsv(await readCsvFile(file)); } catch { rows = []; }
  if (rows.length < 2) { toast('파일에서 주문을 찾지 못했습니다', 4500); return; }

  const head = rows[0].map((h) => h.replace(/\s+/g, ''));
  const col = (name) => head.findIndex((h) => h.startsWith(name.replace(/\s+/g, '')));
  const idx = {
    orderDate: col('주문 날짜'), seller: col('주문처'), channel: col('주문 방법'), name: col('성함'),
    phone: col('전화번호'), address: col('주소'), cards: col('문화누리'), product: col('주문 상품'),
    price: col('주문 가격'), note: col('특이사항'), shipDate: col('출고 날짜'),
  };
  if (idx.name < 0 || idx.orderDate < 0 || idx.product < 0) {
    toast('이 파일은 주문 장부 모양이 아닙니다. "엑셀 파일로 내려받기"로 받은 파일 모양으로 맞춰 주세요.', 6000);
    return;
  }

  const seen = new Set(state.orders.map(orderKey));
  const good = [], problems = [];
  let dup = 0;
  rows.slice(1).forEach((r, i) => {
    const get = (k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim().replace(/^'(?=[=+@])/, '') : '');
    const line = i + 2;
    const o = {
      orderDate: normDate(get('orderDate')),
      seller: get('seller'), channel: get('channel'),
      name: get('name'), phone: get('phone'), address: get('address'),
      product: splitProducts(get('product')).join(', '),
      price: moneyValue(get('price')),
      note: get('note'),
      shipDate: normDate(get('shipDate')),
    };
    o.seller = OLD_SELLER_NAMES[o.seller] || o.seller;
    o.cards = parseCardsCell(get('cards'));
    o.card = o.cards.map((c) => c.number).filter(Boolean).join(', ');
    const missing = [];
    if (!o.name) missing.push('성함');
    if (!o.orderDate) missing.push('주문 날짜');
    if (!o.product) missing.push('주문 상품');
    if (missing.length) { problems.push(`${line}번째 줄: ${missing.join(', ')} 없음`); return; }
    const key = orderKey(o);
    if (seen.has(key)) { dup++; return; }
    seen.add(key);
    good.push(o);
  });

  if (!good.length) {
    toast(dup ? '파일의 주문이 모두 이미 장부에 있습니다' : '넣을 수 있는 주문이 없습니다', 5000);
    if (problems.length) await confirmBox(`넣지 못한 줄:\n${problems.slice(0, 6).join('\n')}`, '확인', '닫기');
    return;
  }
  const names = good.slice(0, 5).map((o) => `· ${o.orderDate.slice(5).replace('-', '/')} ${o.name}`).join('\n');
  const more = good.length > 5 ? `\n… 외 ${good.length - 5}건` : '';
  const skip = [
    dup ? `이미 장부에 있는 주문 ${dup}건은 빼고 넣습니다.` : '',
    problems.length ? `칸이 빠진 줄 ${problems.length}개는 넣지 않습니다.\n${problems.slice(0, 3).join('\n')}` : '',
  ].filter(Boolean).join('\n');
  const ok = await confirmBox(`주문 ${good.length}건을 장부에 넣을까요?\n${names}${more}${skip ? `\n\n${skip}` : ''}`, '넣기', '그만두기');
  if (!ok) return;

  const now = Date.now();
  good.forEach((o, i) => saveQuietly('orders', state.store.newId('orders'), { ...o, createdAt: now + i }));
  setFilter('all');
  state.query = '';
  $('#search').value = '';
  renderList();
  toast(`주문 ${good.length}건을 넣었습니다 ✓`, 4000);
}

/* ---------------- 함께 쓰는 사람 ---------------- */

const cleanEmail = (v) => String(v || '').trim().toLowerCase();
const looksLikeEmail = (v) => /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(v);

function renderPeople() {
  const me = cleanEmail(state.user && state.user.email);
  $('#s-me').textContent = me || '(이메일 없음)';
  const list = [...state.staff].sort((a, b) => byName(a.id, b.id));
  const msg = $('#s-msg');
  if (state.staffError) {
    msg.textContent = 'Firebase 보안 규칙을 새로 게시해야 이 기능을 쓸 수 있습니다.';
    msg.hidden = false;
  }
  $('#staff-list').innerHTML = list.map((s) => {
    const mine = s.id === me;
    const when = s.addedAt ? new Date(s.addedAt).toLocaleDateString('ko-KR') : '';
    const by = s.addedBy ? `${esc(s.addedBy)}님이 ` : '';
    return `
      <li class="product-row staff-row">
        <div class="product-main">
          <span class="product-name">${esc(s.id)}${mine ? ' <small class="me-tag">(나)</small>' : ''}</span>
          <span class="product-usage">${by}${esc(when)}${when ? '에 ' : ''}넣음</span>
        </div>
        <div class="product-actions">
          ${mine ? '' : `<button type="button" class="btn btn-quiet btn-mini btn-del" data-staff-del="${esc(s.id)}">빼기</button>`}
        </div>
      </li>`;
  }).join('');
  const empty = $('#staff-empty');
  empty.hidden = list.length > 0 || state.staffError;
  empty.textContent = '아직 함께 쓰는 사람을 넣지 않았습니다.';
}

function onAddStaff(e) {
  e.preventDefault();
  const input = $('#s-email');
  const email = cleanEmail(input.value);
  const msg = $('#s-msg');
  const fail = (t) => { msg.textContent = t; msg.hidden = false; input.focus(); };
  if (!email) { fail('이메일 주소를 적어 주세요.'); return; }
  if (!looksLikeEmail(email)) { fail('이메일 주소가 맞는지 확인해 주세요. 예: hong@gmail.com'); return; }
  if (state.staff.some((s) => s.id === email)) { fail('이미 들어 있는 계정입니다.'); return; }
  const doc = { addedBy: cleanEmail(state.user && state.user.email), addedAt: Date.now() };
  state.staff = [...state.staff, { id: email, ...doc }];
  state.store.save('staff', email, doc).catch((err) => {
    console.error(err);
    state.staff = state.staff.filter((s) => s.id !== email);
    renderPeople();
    toast(errorText(err, '넣지 못했습니다. 다시 해 주세요.'), 6000);
  });
  input.value = '';
  msg.hidden = true;
  renderPeople();
  toast(`넣었습니다 ✓ 이제 그 이메일로 들어오면 됩니다.`, 4500);
}

async function removeStaff(email) {
  const ok = await confirmBox(`${email}\n이 계정을 빼면 더 이상 장부를 볼 수 없습니다. 뺄까요?`, '빼기', '그만두기');
  if (!ok) return;
  state.staff = state.staff.filter((s) => s.id !== email);
  state.store.remove('staff', email).catch((err) => toast(errorText(err, '빼지 못했습니다'), 6000));
  renderPeople();
  toast('뺐습니다');
}

/* ---------------- 휴대폰에 앱으로 설치 ----------------
   안드로이드·PC 크롬/엣지/삼성 인터넷: 브라우저가 주는 설치 창을 바로 띄웁니다.
   아이폰·아이패드: 설치 창이 없어서 "공유 → 홈 화면에 추가" 방법을 보여 줍니다.
   카카오톡 등 다른 앱 안의 인터넷 창: 설치도 구글 로그인도 안 되므로 바깥 인터넷 앱으로 열게 합니다. */

const install = { prompt: null };
const UA = navigator.userAgent;
const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID = /Android/i.test(UA);
const IN_APP = /KAKAOTALK/i.test(UA) ? 'kakao'
  : /NAVER\(inapp|Instagram|FBAN|FBAV|FB_IAB|Line\/|DaumApps|BAND\/|everytimeApp|; wv\)/i.test(UA) ? 'other' : '';
const INSTALL_LATER = 'pulip-install-later';

const isInstalledApp = () =>
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function renderInstall() {
  const can = !isInstalledApp();
  $$('[data-install]').forEach((b) => { b.hidden = !can; });
  let later = false;
  try { later = Boolean(localStorage.getItem(INSTALL_LATER)); } catch { /* 저장 못 하는 기기 */ }
  $('#install-card').hidden = !(can && (IS_IOS || IS_ANDROID || install.prompt) && !later);
  const where = IS_IOS || IS_ANDROID ? '휴대폰' : '이 컴퓨터';
  $('#install-card b').textContent = `${where}에 앱으로 설치할 수 있어요`;
  $('#btn-install').textContent = `${where}에 앱으로 설치`;

  const banner = $('#banner-inapp');
  banner.hidden = !(IN_APP && can);
  if (IN_APP) {
    $('#banner-inapp-text').textContent = IN_APP === 'kakao'
      ? '카카오톡 안에서 열려 있습니다. 여기서는 로그인과 앱 설치가 안 될 수 있어요.'
      : '다른 앱 안에서 열려 있습니다. 로그인과 앱 설치가 안 되면 오른쪽 위(또는 아래) 메뉴에서 "다른 브라우저로 열기"를 눌러 주세요.';
    banner.querySelector('[data-open-outside]').hidden = IN_APP !== 'kakao';
  }
}

function openOutside() {
  // 카카오톡이 지원하는 "바깥 인터넷 앱으로 열기" 주소
  location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(location.href)}`;
}

async function onInstall() {
  if (IN_APP === 'kakao') { openOutside(); return; }
  if (install.prompt) {
    const p = install.prompt;
    install.prompt = null;
    try {
      await p.prompt();
      const choice = await p.userChoice;
      if (choice && choice.outcome === 'accepted') toast('설치하고 있습니다. 잠시 뒤 홈 화면에 "주문장부" 아이콘이 생깁니다.', 5000);
    } catch {
      showInstallGuide();
    }
    renderInstall();
    return;
  }
  showInstallGuide();
}

const SHARE_ICON = '<svg class="share-ico" viewBox="0 0 24 24" width="22" height="22" aria-label="공유"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 11H5.5v9.5h13V11H17" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

function showInstallGuide() {
  let steps;
  let note = '';
  if (IN_APP) {
    steps = [
      '지금은 다른 앱 안의 인터넷 창이라 설치가 안 됩니다.',
      '오른쪽 위(또는 아래)의 <b>⋮</b> 또는 <b>···</b> 메뉴를 누르세요.',
      '<b>다른 브라우저로 열기</b>(아이폰은 <b>Safari로 열기</b>)를 누른 뒤, 다시 <b>앱으로 설치</b>를 눌러 주세요.',
    ];
  } else if (IS_IOS) {
    steps = [
      `화면 아래(아이패드는 위)의 <b>공유</b> 버튼 ${SHARE_ICON} 을 누르세요.`,
      '나온 목록을 위로 올려 <b>홈 화면에 추가</b>를 누르세요.',
      '오른쪽 위의 <b>추가</b>를 누르면 홈 화면에 <b>주문장부</b> 아이콘이 생깁니다.',
    ];
    note = '설치한 앱을 처음 열면 한 번 더 들어가기(로그인)를 해 주세요.';
  } else if (IS_ANDROID) {
    steps = [
      '오른쪽 위의 <b>⋮</b> 메뉴를 누르세요. (삼성 인터넷은 아래의 <b>≡</b>)',
      '<b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요.',
      '<b>설치</b>(또는 <b>추가</b>)를 누르면 홈 화면에 <b>주문장부</b> 아이콘이 생깁니다.',
    ];
    note = '메뉴에 설치가 안 보이면 이미 설치된 것일 수 있어요. 홈 화면이나 앱 목록에서 "주문장부"를 찾아보세요.';
  } else {
    steps = [
      '크롬이나 엣지에서 이 장부를 여세요.',
      '주소창 오른쪽 끝의 <b>설치</b> 아이콘(모니터 모양)을 누르거나, <b>⋮</b> 메뉴 → <b>앱으로 설치</b>를 누르세요.',
      '휴대폰에 설치하려면 휴대폰에서 이 주소를 열고 <b>휴대폰에 앱으로 설치</b>를 누르세요.',
    ];
  }
  $('#install-steps').innerHTML = steps.map((s) => `<li>${s}</li>`).join('');
  $('#install-note').textContent = note;
  $('#install-note').hidden = !note;
  $('#install-modal').hidden = false;
  $('#install-close').focus();
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();          // 브라우저가 멋대로 띄우지 않게 하고, "앱으로 설치" 버튼으로 띄웁니다.
  install.prompt = e;
  if (document.readyState !== 'loading') renderInstall();
});
window.addEventListener('appinstalled', () => {
  install.prompt = null;
  renderInstall();
  toast('설치했습니다 ✓ 이제 홈 화면의 "주문장부"로 여세요.', 5000);
});

/* ---------------- 오류 문구 ---------------- */

function errorText(err, fallback) {
  const code = err && err.code ? String(err.code) : '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found') || code.includes('invalid-email'))
    return '아이디나 비밀번호가 맞지 않습니다. 다시 확인해 주세요.';
  if (code.includes('popup-blocked'))
    return '로그인 창이 막혔습니다. 주소창 오른쪽의 "팝업 차단" 표시를 눌러 허용한 뒤 다시 눌러 주세요.';
  if (code.includes('unauthorized-domain'))
    return '이 주소가 Firebase에 등록되지 않았습니다. 설치안내 5단계(승인된 도메인)를 확인해 주세요.';
  if (code.includes('operation-not-allowed'))
    return '이 로그인 방법이 Firebase에서 꺼져 있습니다. 설치안내 2단계를 확인해 주세요.';
  if (code.includes('too-many-requests'))
    return '여러 번 틀려서 잠시 막혔습니다. 몇 분 뒤에 다시 해 주세요.';
  if (code.includes('network-request-failed') || code.includes('unavailable'))
    return '인터넷 연결을 확인해 주세요.';
  if (code.includes('permission-denied'))
    return '이 계정은 아직 장부를 쓸 수 없습니다.';
  return fallback;
}

/* ---------------- 이벤트 연결 ---------------- */

function setFilter(f) {
  state.filter = f;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.filter === f));
}

function bindEvents() {
  renderChoices($('#seller-choices'), 'seller', SELLERS);
  renderChoices($('#channel-choices'), 'channel', CHANNELS);

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-stop]')) return;

    const ship = t.closest('[data-ship]');
    if (ship) { e.stopPropagation(); markShipped(ship.dataset.ship); return; }

    const card = t.closest('.order');
    if (card) { go(`#/edit/${encodeURIComponent(card.dataset.id)}`); return; }

    const action = t.closest('[data-action]');
    if (action) {
      if (action.dataset.action === 'new') go('#/new');
      if (action.dataset.action === 'back') leaveForm();
      return;
    }

    const tab = t.closest('[data-filter]');
    if (tab) { setFilter(tab.dataset.filter); renderList(); return; }

    const sf = t.closest('[data-seller-filter]');
    if (sf) { state.sellerFilter = sf.dataset.sellerFilter; renderList(); return; }

    const lay = t.closest('[data-layout]');
    if (lay) { setLayout(lay.dataset.layout); return; }

    const vSend = t.closest('#btn-verify-send');
    if (vSend) { onVerifySend(vSend); return; }
    const vCheck = t.closest('#btn-verify-check');
    if (vCheck) { onVerifyCheck(vCheck); return; }

    if (t.closest('[data-install]')) { onInstall(); return; }
    if (t.closest('[data-open-outside]')) { openOutside(); return; }
    if (t.closest('#install-later')) {
      try { localStorage.setItem(INSTALL_LATER, '1'); } catch { /* 무시 */ }
      renderInstall();
      toast('나중에 목록 맨 아래 "휴대폰에 앱으로 설치"로 할 수 있어요.', 4000);
      return;
    }
    if (t.closest('#install-close') || t.id === 'install-modal') { $('#install-modal').hidden = true; return; }

    const dropProduct = t.closest('[data-drop-product]');
    if (dropProduct) { dropProductInput(Number(dropProduct.dataset.dropProduct)); return; }
    const rmCard = t.closest('[data-remove-card]');
    if (rmCard) { removeCardInput(Number(rmCard.dataset.removeCard)); return; }

    const pPhoto = t.closest('[data-p-photo]');
    if (pPhoto) { openPhotoViewer(pPhoto.dataset.pPhoto); return; }

    const cust = t.closest('[data-customer]');
    if (cust) { fillCustomer(cust.dataset.customer); return; }

    const acItem = t.closest('[data-ac]');
    if (acItem) { chooseAc(Number(acItem.dataset.ac)); return; }

    const pEdit = t.closest('[data-p-edit]');
    if (pEdit) { openProductEdit(pEdit.dataset.pEdit); return; }
    const sDel = t.closest('[data-staff-del]');
    if (sDel) { removeStaff(sDel.dataset.staffDel); return; }
    const pDel = t.closest('[data-p-del]');
    if (pDel) { deleteProduct(pDel.dataset.pDel); }
  });

  // 자동완성 항목을 누를 때 입력칸이 포커스를 잃지 않게
  $('#product-ac').addEventListener('pointerdown', (e) => e.preventDefault());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('order')) e.target.click();
  });

  $('#search').addEventListener('input', (e) => { state.query = e.target.value; renderList(); });

  const form = $('#form-order');
  form.addEventListener('input', (e) => {
    state.formDirty = true;
    $('#form-error').hidden = true;
    e.target.classList.remove('invalid');
    if (e.target.classList.contains('autogrow')) autogrow(e.target);
  });
  form.addEventListener('change', (e) => {
    if (e.target.type === 'radio') {
      state.formDirty = true;
      $('#form-error').hidden = true;
      e.target.closest('.choice-group').classList.remove('invalid');
    }
  });
  $(F.phone).addEventListener('input', (e) => { e.target.value = fmtPhone(e.target.value); renderCustomerSuggest(); });
  $('#card-list').addEventListener('input', (e) => {
    if (e.target.classList.contains('f-card')) e.target.value = fmtCard(e.target.value);
    if (e.target.classList.contains('f-card-amount')) { e.target.value = fmtPriceInput(e.target.value); updateCardSum(); }
  });
  $('#btn-add-card').addEventListener('click', addCardInput);
  $('#f-price').addEventListener('input', (e) => {
    e.target.value = fmtPriceInput(e.target.value);
    state.priceAuto = false;          // 직접 고친 가격
    $('#price-auto').hidden = true;
    updateCardSum();
  });
  $(F.name).addEventListener('input', renderCustomerSuggest);
  $(F.shipDate).addEventListener('input', updateShipToggle);
  $(F.shipDate).addEventListener('change', updateShipToggle);
  $('#btn-ship-toggle').addEventListener('click', () => {
    $(F.shipDate).value = $(F.shipDate).value ? '' : today();
    state.formDirty = true;
    updateShipToggle();
  });

  const rows = $('#product-rows');
  const isProduct = (el) => el && el.classList && el.classList.contains('f-product');
  rows.addEventListener('focusin', (e) => { if (isProduct(e.target)) { ac.input = e.target; renderAc(); } });
  rows.addEventListener('input', (e) => { if (isProduct(e.target)) { ac.input = e.target; renderAc(); updateAutoPrice(); } });
  rows.addEventListener('keydown', (e) => { if (isProduct(e.target)) onProductKey(e); });
  rows.addEventListener('focusout', (e) => {
    if (!isProduct(e.target)) return;
    const el = e.target;
    setTimeout(() => { if (ac.input === el && document.activeElement !== el) hideAc(); }, 120);
  });
  $('#btn-add-product-row').addEventListener('click', addProductInput);

  form.addEventListener('submit', onSubmit);
  $('#btn-delete').addEventListener('click', onDelete);
  $('#btn-export').addEventListener('click', exportCsv);
  $('#btn-import-orders').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', onImportFile);
  $('#btn-find-address').addEventListener('click', openAddressSearch);
  $('#btn-address-close').addEventListener('click', closeAddressSearch);
  $('#address-modal').addEventListener('click', (e) => { if (e.target.id === 'address-modal') closeAddressSearch(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#address-modal').hidden) closeAddressSearch();
    if (e.key === 'Escape' && !$('#install-modal').hidden) $('#install-modal').hidden = true;
    if (e.key === 'Escape' && !$('#photo-modal').hidden) closePhotoViewer();
    else if (e.key === 'Escape' && !$('#product-modal').hidden && $('#modal').hidden) closeProductEdit();
  });

  $('#form-product').addEventListener('submit', onAddProduct);
  $('#p-name').addEventListener('input', renderProducts);
  $('#btn-import').addEventListener('click', importProducts);
  $('#p-photo-btn').addEventListener('click', () => pickPhoto('new'));
  $('#p-price').addEventListener('input', (e) => { e.target.value = fmtPriceInput(e.target.value); });
  $('#form-staff').addEventListener('submit', onAddStaff);
  $('#s-email').addEventListener('input', () => { if (!state.staffError) $('#s-msg').hidden = true; });
  $('#form-product-edit').addEventListener('submit', saveProductEdit);
  $('#form-product-edit').addEventListener('input', () => { $('#pe-error').hidden = true; });
  $('#pe-price').addEventListener('input', (e) => { e.target.value = fmtPriceInput(e.target.value); });
  $('#pe-cancel').addEventListener('click', closeProductEdit);
  $('#pe-photo').addEventListener('click', () => pickPhoto(state.editingProductId));
  $('#pe-photo-pick').addEventListener('click', () => pickPhoto(state.editingProductId));
  $('#pe-photo-remove').addEventListener('click', () => removeProductPhoto(state.editingProductId));
  $('#product-modal').addEventListener('click', (e) => { if (e.target.id === 'product-modal') closeProductEdit(); });
  $('#p-photo-clear').addEventListener('click', () => setNewPhoto(null));
  $('#photo-file').addEventListener('change', onPhotoFile);
  $('#photo-close').addEventListener('click', closePhotoViewer);
  $('#photo-change').addEventListener('click', () => { const pid = state.viewerPid; closePhotoViewer(); pickPhoto(pid); });
  $('#photo-remove').addEventListener('click', () => removeProductPhoto(state.viewerPid));
  $('#photo-modal').addEventListener('click', (e) => { if (e.target.id === 'photo-modal') closePhotoViewer(); });

  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err.hidden = true;
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = '들어가는 중…';
    try {
      const email = $('#login-email').value.trim();
      await state.store.login(email, $('#login-password').value);
      rememberEmailLogin(email);
    } catch (ex) {
      err.textContent = errorText(ex, '들어가지 못했습니다. 다시 해 주세요.');
      err.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '들어가기';
    }
  });

  $('#btn-google').addEventListener('click', async (e) => {
    const err = $('#login-error');
    err.hidden = true;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await state.store.loginWithGoogle();
      rememberEmailLogin('');
    } catch (ex) {
      const code = String(ex && ex.code || '');
      // 사용자가 로그인 창을 그냥 닫은 경우는 오류로 보이지 않게
      if (!code.includes('popup-closed-by-user') && !code.includes('cancelled-popup-request')) {
        console.error(ex);
        err.textContent = errorText(ex, '들어가지 못했습니다. 다시 눌러 주세요.');
        err.hidden = false;
      }
    } finally {
      btn.disabled = false;
    }
  });

  $('#auto-login').addEventListener('change', onAutoLoginChange);

  $('#btn-logout').addEventListener('click', async () => {
    const ok = await confirmBox('나가시겠어요?\n다음에 들어올 때 다시 로그인해야 합니다.', '나가기', '그대로 있기');
    if (ok) state.store.logout();
  });

  // 실수로 창을 닫을 때 적던 내용이 날아가지 않게
  window.addEventListener('beforeunload', (e) => {
    if (state.view === 'form' && state.formDirty) { e.preventDefault(); e.returnValue = ''; }
  });

  const updateOnline = () => { $('#banner-offline').hidden = navigator.onLine; };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();
}

/* ---------------- 자동 로그인 ---------------- */

const AUTO_LOGIN = 'pulip-auto-login';     // '0' 이면 끔. 없으면 켬
const LAST_LOGIN = 'pulip-last-login';     // 마지막에 이메일로 들어온 경우 그 이메일

function autoLoginOn() {
  try { return localStorage.getItem(AUTO_LOGIN) !== '0'; } catch { return true; }
}

function onAutoLoginChange(e) {
  const on = e.target.checked;
  try {
    localStorage.setItem(AUTO_LOGIN, on ? '1' : '0');
    if (!on) localStorage.removeItem(LAST_LOGIN);
  } catch { /* 저장 못 하는 기기 */ }
  state.store.setAutoLogin(on).catch((err) => console.warn('자동 로그인 설정 실패', err));
}

function rememberEmailLogin(email) {
  try {
    if (email && autoLoginOn()) localStorage.setItem(LAST_LOGIN, email);
    else localStorage.removeItem(LAST_LOGIN);
  } catch { /* 저장 못 하는 기기 */ }
}

// 지난번에 이메일로 들어왔으면 이메일 칸을 펼치고 채워 둡니다. 비밀번호는 앱이 저장하지 않습니다.
function prepareLogin() {
  $('#auto-login').checked = autoLoginOn();
  $('#login-password').value = '';
  let last = '';
  try { last = localStorage.getItem(LAST_LOGIN) || ''; } catch { /* 무시 */ }
  if (last) {
    $('.login-email').open = true;
    $('#login-email').value = last;
  }
}

/* ---------------- 장부를 못 여는 계정 안내 ---------------- */

function renderBlocked(user, err) {
  const denied = String(err && err.code || '').includes('permission-denied');
  const needVerify = denied && user.email && !user.verified;
  $('#topnav').hidden = true;
  const who = user.email ? `지금 들어온 계정: <b>${esc(user.email)}</b><br>` : '';
  $('#view-loading').innerHTML = needVerify ? `
    <div class="card narrow verify-card">
      <h2>이메일을 한 번 확인해 주세요</h2>
      <p class="hint">${who}이메일과 비밀번호로 만든 계정은, 본인 이메일이 맞는지 처음 한 번 확인해야 장부가 열립니다.</p>
      <ol class="install-steps">
        <li>아래 <b>확인 메일 보내기</b>를 누르세요.</li>
        <li>메일함에서 받은 메일을 열고 안의 <b>주소(링크)</b>를 누르세요. 안 보이면 <b>스팸함</b>도 봐 주세요.</li>
        <li>이 화면으로 돌아와 <b>확인했어요</b>를 누르세요.</li>
      </ol>
      <button type="button" id="btn-verify-send" class="btn btn-primary btn-block">확인 메일 보내기</button>
      <button type="button" id="btn-verify-check" class="btn btn-outline btn-block">확인했어요</button>
      <p id="verify-msg" class="verify-msg" role="status" hidden></p>
      <p class="hint verify-more">지메일이면 메일 없이 <b>나가기</b> → <b>Google로 들어가기</b>로도 됩니다.</p>
    </div>` :
    `<p class="center big-msg">${esc(errorText(err, '장부를 불러오지 못했습니다.'))}` +
    (who ? `<br><small>${who}` +
      (denied ? '장부를 이미 쓰고 있는 분께 이 이메일을 <b>사람</b> 메뉴에서 넣어 달라고 하세요.<br>넣어 준 뒤 이 화면을 새로 고침하면 됩니다.<br>' : '') +
      '다른 계정으로 들어가려면 오른쪽 위 "나가기"를 누르세요.</small>' : '') + '</p>';
  showView('loading');
}

function verifyMsg(text, bad = false) {
  const el = $('#verify-msg');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('bad', bad);
  el.hidden = false;
}

async function onVerifySend(btn) {
  btn.disabled = true;
  try {
    await state.store.sendVerifyMail();
    verifyMsg(`${state.user.email} 로 메일을 보냈습니다. 메일 안의 주소를 누른 뒤 "확인했어요"를 눌러 주세요.`);
    btn.textContent = '메일 다시 보내기';
  } catch (err) {
    console.error(err);
    verifyMsg(String(err && err.code || '').includes('too-many-requests')
      ? '방금 보냈습니다. 메일함과 스팸함을 먼저 보시고, 없으면 몇 분 뒤에 다시 눌러 주세요.'
      : errorText(err, '메일을 보내지 못했습니다. 다시 눌러 주세요.'), true);
  } finally {
    btn.disabled = false;
  }
}

async function onVerifyCheck(btn) {
  btn.disabled = true;
  try {
    if (await state.store.checkVerified()) { location.reload(); return; }
    verifyMsg('아직 확인되지 않았습니다. 메일 안의 주소를 누른 뒤 다시 눌러 주세요.', true);
  } catch (err) {
    console.error(err);
    verifyMsg(errorText(err, '확인하지 못했습니다. 다시 눌러 주세요.'), true);
  }
  btn.disabled = false;
}

/* ---------------- 시작 ---------------- */

function onProductsChanged(list) {
  state.products = list;
  if (state.view === 'products') renderProducts();
  if (state.editingProductId && !state.products.some((p) => p.id === state.editingProductId)) closeProductEdit();
  if (state.view === 'form' && !$('#product-ac').hidden) renderAc();
}

async function start() {
  bindEvents();
  renderInstall();
  try {
    state.store = await createStore();
  } catch (err) {
    console.error(err);
    $('#view-loading').innerHTML =
      '<p class="center big-msg">앱을 열지 못했습니다.<br>인터넷에 연결한 뒤 다시 열어 주세요.</p>';
    return;
  }
  $('#banner-demo').hidden = !state.store.demo;
  const loadingHtml = $('#view-loading').innerHTML;
  if (!autoLoginOn()) state.store.setAutoLogin(false).catch((err) => console.warn('자동 로그인 설정 실패', err));

  state.store.onAuth((user) => {
    state.unsubs.forEach((u) => u());
    state.unsubs = [];
    state.user = user;
    clearTimeout(state.slowTimer);
    $('#view-loading').innerHTML = loadingHtml;   // 앞 계정의 안내 글이 남지 않게
    if (!user) {
      state.orders = [];
      state.products = [];
      state.staff = [];
      state.loaded = false;
      $('#btn-logout').hidden = true;
      $('#topnav').hidden = true;
      prepareLogin();
      showView('login');
      return;
    }
    $('#btn-logout').hidden = state.store.demo;
    $('#topnav').hidden = false;
    state.loaded = false;
    showView('loading');
    state.slowTimer = setTimeout(() => {
      if (!state.loaded && state.view === 'loading') {
        $('#view-loading').innerHTML =
          '<p class="center big-msg">장부를 불러오는 데 시간이 오래 걸립니다.<br>' +
          '<small>인터넷 연결을 확인한 뒤 새로 고침해 주세요.</small></p>';
      }
    }, 15000);

    state.unsubs.push(state.store.subscribe('orders',
      (list) => {
        const first = !state.loaded;
        state.orders = list.map(fixSellerName);
        state.loaded = true;
        if (first) route();
        else if (state.view === 'list') renderList();
        else if (state.view === 'products') renderProducts();
      },
      (err) => {
        console.error(err);
        clearTimeout(state.slowTimer);   // 안내 글이 "오래 걸립니다"로 덮이지 않게
        renderBlocked(user, err);
      }
    ));

    // 함께 쓰는 사람 목록 (규칙을 새로 게시하기 전에는 못 불러올 수 있음)
    state.staffError = false;
    state.unsubs.push(state.store.subscribe('staff', (list) => {
      state.staff = list;
      state.staffError = false;
      if (state.view === 'people') renderPeople();
    }, (err) => {
      console.warn(err);
      state.staffError = true;
      if (state.view === 'people') renderPeople();
    }));

    // 상품 목록은 못 불러와도 주문 장부는 쓸 수 있게 합니다.
    state.unsubs.push(state.store.subscribe('products', onProductsChanged, (err) => {
      console.error(err);
      // 장부 자체를 못 여는 계정에는 따로 안내가 나오므로, 장부가 열린 경우에만 알립니다.
      setTimeout(() => {
        if (!state.loaded || state.productsWarned) return;
        state.productsWarned = true;
        toast('상품 목록을 불러오지 못했습니다. Firebase 보안 규칙을 새로 게시했는지 확인해 주세요.', 7000);
      }, 1500);
    }));
  });
}

start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('서비스워커 등록 실패', e));
  });
}
