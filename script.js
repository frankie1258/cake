// ===== ค่าเริ่มต้น =====
const db = firebase.firestore(), auth = firebase.auth();
const CATEGORIES = { 'เค้ก':'🍰', 'เบเกอรี่':'🥐', 'กาแฟ':'☕', 'ชาและนม':'🧋', 'น้ำผลไม้และโซดา':'🍹' };
const SAMPLE_MENU = [
  { id:1, name:'เค้กสตรอว์เบอร์รี', category:'เค้ก', price:95, status:'พร้อมขาย', image:'', detail:'เนื้อสปันจ์นุ่ม ครีมสด และสตรอว์เบอร์รี' },
  { id:2, name:'ช็อกโกแลตฟัดจ์', category:'เค้ก', price:105, status:'พร้อมขาย', image:'', detail:'ช็อกโกแลตเข้มข้น หวานกำลังดี' },
  { id:3, name:'ครัวซองต์เนยสด', category:'เบเกอรี่', price:65, status:'หมด', image:'', detail:'อบใหม่ทุกเช้า' },
  { id:4, name:'ลาเต้เย็น', category:'กาแฟ', price:70, status:'พร้อมขาย', image:'', detail:'เอสเปรสโซ่กับนมสด' },
  { id:5, name:'ชาไทยนมสด', category:'ชาและนม', price:55, status:'พร้อมขาย', image:'', detail:'หอมชาไทย ทานคู่กับเค้ก' }
];
const SAMPLE_PROMOS = [{ code:'SWEET10', type:'percent', value:10, min:100, active:true }];
const SAMPLE_SETTINGS = { base:20, km:8, flat:50, lat:18.7877, lng:98.9931, bank:'(ใส่ชื่อธนาคาร เลขบัญชี และชื่อบัญชีในหน้าแอดมิน)' };
const STATUS = { 'ใหม่':'danger', 'รับออเดอร์แล้ว':'primary', 'กำลังจัดส่ง':'warning', 'สำเร็จ':'success', 'ยกเลิก':'secondary' };
const NEXT = { 'ใหม่':['รับออเดอร์แล้ว','รับออเดอร์'], 'รับออเดอร์แล้ว':['กำลังจัดส่ง','ส่งของ'], 'กำลังจัดส่ง':['สำเร็จ','ส่งถึงแล้ว'] };

// ===== เครื่องมือช่วย =====
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baht = n => n.toLocaleString('th-TH') + ' บาท';
const fail = e => alert('บันทึก/โหลดข้อมูลไม่สำเร็จ: ' + e.message);
const save = (col, id, data) => db.collection(col).doc(String(id)).set(data).catch(fail);
const remove = (col, id) => db.collection(col).doc(String(id)).delete().catch(fail);
const picture = m => m.image ? `<img src="${esc(m.image)}" alt="${esc(m.name)}">` : CATEGORIES[m.category];

let menu = [], promos = [], orders = [];
let settings = { ...SAMPLE_SETTINGS };
let cart = {};              // { รหัสเมนู: จำนวน }
let couponCode = '';
let pin = null, map = null, marker = null;
let editingId = null, currentImage = '', reading = false;
let isAdmin = false, stopOrders = null;

const cartModal = new bootstrap.Modal($('cartModal'));
const loginModal = new bootstrap.Modal($('loginModal'));
const formModal = new bootstrap.Modal($('formModal'));

// ===== โหมดลูกค้า =====
function renderShop() {
  const q = $('search').value.trim().toLowerCase(), cat = $('filter').value;
  const items = menu.filter(m => m.name.toLowerCase().includes(q) && (!cat || m.category === cat));
  $('shopList').innerHTML = items.map(m => {
    const ok = m.status === 'พร้อมขาย';
    return `<div class="col-sm-6 col-lg-4"><div class="card h-100 ${ok ? '' : 'sold'}">
      <div class="thumb">${picture(m)}</div>
      <div class="card-body">
        <h5>${esc(m.name)}</h5>
        <div class="small text-secondary">${esc(m.detail)}</div>
        <div class="d-flex justify-content-between align-items-center mt-3">
          <span class="price">${baht(m.price)}</span>
          <button class="btn btn-main" data-add="${m.id}" ${ok ? '' : 'disabled'}>${ok ? 'ซื้อ' : 'สินค้าหมด'}</button>
        </div>
      </div></div></div>`;
  }).join('') || '<p class="text-center py-4">ไม่พบเมนู</p>';

  $('promoList').innerHTML = promos.filter(p => p.active).map(p => `
    <div class="col-md-6"><div class="promo">🎟️ โค้ด <b>${esc(p.code)}</b> ลด ${p.type === 'percent' ? p.value + '%' : baht(p.value)}
    ${p.min ? 'เมื่อซื้อครบ ' + baht(p.min) : ''}</div></div>`).join('');
}

// รายการในตะกร้า (ตัดของที่ถูกลบหรือหมดแล้วออก)
function cartLines() {
  return Object.keys(cart).map(id => {
    const m = menu.find(x => x.id === Number(id) && x.status === 'พร้อมขาย');
    if (!m) { delete cart[id]; return null; }
    return { id:m.id, name:m.name, price:m.price, qty:cart[id] };
  }).filter(Boolean);
}

// ระยะทางเส้นตรงบนผิวโลก (กม.)
function distanceKm(a, b) {
  const r = d => d * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 +
            Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function calculate() {
  const lines = cartLines();
  const subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const km = pin ? distanceKm(settings, pin) : null;
  const delivery = !lines.length ? 0 : pin ? Math.ceil(settings.base + settings.km * km) : settings.flat;
  const promo = promos.find(p => p.active && p.code === couponCode && subtotal >= p.min);
  const discount = !promo ? 0 : Math.min(subtotal, promo.type === 'percent' ? Math.floor(subtotal * promo.value / 100) : promo.value);
  return { lines, subtotal, km, delivery, discount, coupon: promo ? promo.code : '', total: subtotal - discount + delivery };
}

function renderCart() {
  const c = calculate();
  $('cartCount').textContent = c.lines.reduce((s, l) => s + l.qty, 0);
  $('cartItems').innerHTML = c.lines.map(l => `
    <div class="d-flex align-items-center gap-2 mb-2">
      <span class="flex-grow-1">${esc(l.name)}<br><small>${baht(l.price)}</small></span>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-qty="${l.id}" data-step="-1" aria-label="ลดจำนวน">−</button>
      <b>${l.qty}</b>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-qty="${l.id}" data-step="1" aria-label="เพิ่มจำนวน">+</button>
      <b class="text-end" style="min-width:6rem">${baht(l.price * l.qty)}</b>
    </div>`).join('') || '<p class="text-center">ยังไม่มีสินค้าในตะกร้า เลือกขนมก่อนนะ 🥐</p>';
  $('orderForm').classList.toggle('d-none', !c.lines.length);

  $('totals').innerHTML = `
    <div class="d-flex justify-content-between"><span>ค่าสินค้า</span><span>${baht(c.subtotal)}</span></div>
    <div class="d-flex justify-content-between text-danger"><span>ส่วนลด</span><span>-${baht(c.discount)}</span></div>
    <div class="d-flex justify-content-between"><span>ค่าจัดส่ง ${c.km === null ? '(เหมาจ่าย)' : '(' + c.km.toFixed(1) + ' กม.)'}</span><span>${baht(c.delivery)}</span></div>
    <hr><div class="d-flex justify-content-between price"><span>ยอดสุทธิ</span><span>${baht(c.total)}</span></div>`;
  $('couponText').textContent = !couponCode ? '' : c.coupon ? `ใช้คูปอง ${c.coupon} แล้ว` : 'คูปองไม่ถูกต้อง ปิดใช้แล้ว หรือยอดซื้อไม่ถึงขั้นต่ำ';
  $('pinText').textContent = pin ? `ปักหมุดแล้ว: ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)} (คิดจากระยะเส้นตรง)`
    : map ? 'แตะบนแผนที่เพื่อปักหมุด' : 'โหลดแผนที่ไม่ได้ พิมพ์ที่อยู่แทนได้';
  $('clearPin').classList.toggle('d-none', !pin);
  $('bankInfo').textContent = 'โอนเข้าบัญชี: ' + settings.bank;
  $('bankInfo').classList.toggle('d-none', !$('payBank').checked);
}

function setPin(latlng) {
  pin = latlng ? { lat: latlng.lat, lng: latlng.lng } : null;
  if (map) {
    if (marker) { marker.remove(); marker = null; }
    if (pin) { marker = L.marker(pin).addTo(map); map.panTo(pin); }
  }
  renderCart();
}
function setupMap() {
  if (!window.L) { $('map').classList.add('d-none'); return; }
  if (!map) {
    map = L.map('map').setView([settings.lat, settings.lng], 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(map);
    L.circleMarker([settings.lat, settings.lng], { color:'#b8434f' }).addTo(map).bindTooltip('ร้าน');
    map.on('click', e => setPin(e.latlng));
  }
  map.invalidateSize();
}
$('cartModal').addEventListener('shown.bs.modal', () => { setupMap(); renderCart(); });
$('cartBtn').addEventListener('click', () => { renderCart(); cartModal.show(); });
$('shopList').addEventListener('click', e => {
  const b = e.target.closest('[data-add]');
  if (!b) return;
  cart[b.dataset.add] = (cart[b.dataset.add] || 0) + 1;
  renderCart(); cartModal.show();
});
$('cartItems').addEventListener('click', e => {
  const b = e.target.closest('[data-qty]');
  if (!b) return;
  cart[b.dataset.qty] += Number(b.dataset.step);
  if (cart[b.dataset.qty] <= 0) delete cart[b.dataset.qty];
  renderCart();
});
$('clearPin').addEventListener('click', () => setPin(null));
$('locateBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return alert('เบราว์เซอร์นี้หาตำแหน่งไม่ได้');
  navigator.geolocation.getCurrentPosition(
    p => setPin({ lat:p.coords.latitude, lng:p.coords.longitude }),
    () => alert('หาตำแหน่งไม่ได้ ลองแตะบนแผนที่หรือพิมพ์ที่อยู่'));
});
$('applyCoupon').addEventListener('click', () => { couponCode = $('coupon').value.trim().toUpperCase(); renderCart(); });
$('coupon').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('applyCoupon').click(); } });
document.getElementsByName('pay').forEach(r => r.addEventListener('change', renderCart));

$('orderForm').addEventListener('submit', async e => {
  e.preventDefault();
  const address = $('cAddress').value.trim();
  if (!address && !pin) return alert('กรุณาพิมพ์ที่อยู่หรือปักหมุด');
  const c = calculate();
  if (!c.lines.length) return renderCart();
  const order = { id: Date.now(), name:$('cName').value.trim(), phone:$('cPhone').value, address, pin,
    pay: document.querySelector('[name=pay]:checked').value, status:'ใหม่', ...c };
  const btn = e.target.querySelector('button:not([type])');
  btn.disabled = true;
  try { await db.collection('orders').doc(String(order.id)).set(order); }
  catch (err) { return fail(err); }
  finally { btn.disabled = false; }
  cart = {}; couponCode = ''; $('orderForm').reset(); setPin(null); cartModal.hide();
  alert(`สั่งซื้อสำเร็จ! เลขออเดอร์ #${String(order.id).slice(-6)}\nยอดชำระ ${baht(order.total)} (${order.pay})`);
});

// ===== เข้า / ออก โหมดแอดมิน =====
function showMode() {
  $('customerView').classList.toggle('d-none', isAdmin);
  $('adminView').classList.toggle('d-none', !isAdmin);
  $('cartBtn').classList.toggle('d-none', isAdmin);
  $('adminBtn').classList.toggle('d-none', isAdmin);
  $('logoutBtn').classList.toggle('d-none', !isAdmin);
}
$('adminBtn').addEventListener('click', () => { $('loginForm').reset(); $('loginError').textContent = ''; loginModal.show(); });
$('loginForm').addEventListener('submit', e => {
  e.preventDefault();
  auth.signInWithEmailAndPassword($('user').value.trim(), $('pass').value)
    .then(() => loginModal.hide())
    .catch(() => $('loginError').textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง');
});
$('logoutBtn').addEventListener('click', () => auth.signOut());
document.querySelectorAll('[data-tab]').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(b => {
    b.classList.toggle('active', b === btn);
    $('tab-' + b.dataset.tab).classList.toggle('d-none', b !== btn);
  });
}));

// ===== หน้าแอดมิน =====
function renderAdmin() {
  $('newCount').textContent = orders.filter(o => o.status === 'ใหม่').length;
  $('orderList').innerHTML = orders.map(o => `
    <div class="col-lg-6"><div class="panel p-3 h-100">
      <div class="d-flex justify-content-between"><b>ออเดอร์ #${String(o.id).slice(-6)}</b><span class="badge text-bg-${STATUS[o.status]}">${o.status}</span></div>
      <small>${new Date(o.id).toLocaleString('th-TH')}</small>
      <div>👤 ${esc(o.name)} · 📞 ${esc(o.phone)}</div>
      <div>🏠 ${esc(o.address || 'ดูจากหมุด')}</div>
      ${o.pin ? `<a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${Number(o.pin.lat)},${Number(o.pin.lng)}">📍 เปิดหมุดในแผนที่</a>` : ''}
      <ul class="my-2">${o.lines.map(l => `<li>${esc(l.name)} × ${l.qty}</li>`).join('')}</ul>
      <div>ส่วนลด ${baht(o.discount)} ${esc(o.coupon)} · ค่าส่ง ${baht(o.delivery)}</div>
      <div class="price">${baht(o.total)} <small>(${esc(o.pay)})</small></div>
      <div class="d-flex gap-2 mt-2">
        ${NEXT[o.status] ? `<button class="btn btn-sm btn-main" data-order="${o.id}" data-to="${NEXT[o.status][0]}">${NEXT[o.status][1]}</button>
        <button class="btn btn-sm btn-outline-danger" data-order="${o.id}" data-to="ยกเลิก">ยกเลิก</button>` : ''}
      </div></div></div>`).join('') || '<p>ยังไม่มีออเดอร์</p>';

  $('menuRows').innerHTML = menu.map(m => `
    <tr><td><div class="mini">${picture(m)}</div></td>
      <td>${esc(m.name)}<br><small>${esc(m.category)}</small></td>
      <td>${baht(m.price)}</td>
      <td><div class="form-check form-switch"><input class="form-check-input" type="checkbox" data-toggle-menu="${m.id}" aria-label="พร้อมขาย ${esc(m.name)}" ${m.status === 'พร้อมขาย' ? 'checked' : ''}></div></td>
      <td class="text-nowrap"><button class="btn btn-sm btn-outline-primary" data-edit="${m.id}">แก้ไข</button>
        <button class="btn btn-sm btn-outline-danger" data-del="${m.id}">ลบ</button></td></tr>`).join('');

  $('promoRows').innerHTML = promos.map((p, i) => `
    <div class="promo d-flex align-items-center gap-2 mb-2 flex-wrap">
      <span class="flex-grow-1"><b>${esc(p.code)}</b> ลด ${p.type === 'percent' ? p.value + '%' : baht(p.value)} (ขั้นต่ำ ${baht(p.min)}) ${p.active ? '✅ เปิดใช้' : '⛔ ปิดอยู่'}</span>
      <button class="btn btn-sm btn-outline-secondary" data-promo="${i}" data-act="toggle">${p.active ? 'ปิด' : 'เปิด'}</button>
      <button class="btn btn-sm btn-outline-danger" data-promo="${i}" data-act="delete">ลบ</button>
    </div>`).join('') || '<p>ยังไม่มีโปรโมชั่น</p>';
}
$('orderList').addEventListener('click', e => {
  const b = e.target.closest('[data-order]');
  if (!b || (b.dataset.to === 'ยกเลิก' && !confirm('ยกเลิกออเดอร์นี้?'))) return;
  db.collection('orders').doc(b.dataset.order).update({ status: b.dataset.to }).catch(fail);
});

// เมนู: เพิ่ม / แก้ไข / ลบ / เปิดปิดการขาย
function showImage(src) {
  currentImage = src;
  $('previewBox').classList.toggle('d-none', !src);
  if (src) $('preview').src = src;
}
function openForm(item) {
  editingId = item ? item.id : null;
  $('form').reset();
  $('formTitle').textContent = item ? 'แก้ไขเมนู' : 'เพิ่มเมนูใหม่';
  if (item) ['name','category','price','status','detail'].forEach(f => $(f).value = item[f]);
  showImage(item ? item.image : '');
  if (currentImage && !currentImage.startsWith('data:')) $('image').value = currentImage;
  formModal.show();
}
$('addBtn').addEventListener('click', () => openForm(null));
$('menuRows').addEventListener('click', e => {
  const edit = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
  if (edit) openForm(menu.find(m => m.id === Number(edit.dataset.edit)));
  if (del && confirm('ลบเมนูนี้ใช่ไหม?')) remove('menu', del.dataset.del);
});
$('menuRows').addEventListener('change', e => {
  const id = Number(e.target.dataset.toggleMenu);
  save('menu', id, { ...menu.find(m => m.id === id), status: e.target.checked ? 'พร้อมขาย' : 'หมด' });
});
$('imageFile').addEventListener('change', () => {
  const file = $('imageFile').files[0];
  if (!file) return;
  const url = URL.createObjectURL(file), img = new Image();
  reading = true;
  const done = () => { URL.revokeObjectURL(url); reading = false; };
  img.onload = () => {   // ย่อรูปก่อนเก็บ
    const scale = Math.min(1, 600 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    $('image').value = '';
    showImage(canvas.toDataURL('image/jpeg', 0.8));
    done();
  };
  img.onerror = () => { alert('เปิดไฟล์รูปนี้ไม่ได้'); $('imageFile').value = ''; done(); };
  img.src = url;
});
$('image').addEventListener('input', () => { $('imageFile').value = ''; showImage($('image').value.trim()); });
$('removeImage').addEventListener('click', () => { $('image').value = ''; $('imageFile').value = ''; showImage(''); });
$('form').addEventListener('submit', e => {
  e.preventDefault();
  if (reading) return;
  const data = { name:$('name').value.trim(), category:$('category').value, price:Number($('price').value),
    status:$('status').value, image:currentImage, detail:$('detail').value.trim() };
  const id = editingId ?? Date.now();
  save('menu', id, { id, ...data });
  formModal.hide();
});

// โปรโมชั่น (โค้ดซ้ำ = แก้ไขของเดิม)
$('promoForm').addEventListener('submit', e => {
  e.preventDefault();
  const p = { code:$('pCode').value.toUpperCase(), type:$('pType').value, value:Number($('pValue').value), min:Number($('pMin').value), active:true };
  if (p.type === 'percent' && p.value > 100) return alert('เปอร์เซ็นต์ต้องไม่เกิน 100');
  save('promos', p.code, p);
  e.target.reset();
});
$('promoRows').addEventListener('click', e => {
  const b = e.target.closest('[data-promo]');
  if (!b) return;
  const i = Number(b.dataset.promo);
  if (b.dataset.act === 'toggle') save('promos', promos[i].code, { ...promos[i], active: !promos[i].active });
  else if (confirm('ลบโปรโมชั่นนี้?')) remove('promos', promos[i].code);
});

// ตั้งค่าร้าน
const FIELDS = { sBase:'base', sKm:'km', sFlat:'flat', sLat:'lat', sLng:'lng', sBank:'bank' };
function fillSettings() { for (const id in FIELDS) $(id).value = settings[FIELDS[id]]; }
$('settingsForm').addEventListener('submit', e => {
  e.preventDefault();
  const data = {};
  for (const id in FIELDS) data[FIELDS[id]] = id === 'sBank' ? $(id).value.trim() : Number($(id).value);
  db.collection('settings').doc('shop').set(data).then(() => alert('บันทึกแล้ว')).catch(fail);
});

// ===== ข้อมูลเรียลไทม์จาก Firestore =====
const renderAll = () => { renderShop(); renderCart(); renderAdmin(); };
db.collection('menu').onSnapshot(s => { menu = s.docs.map(d => d.data()).sort((a, b) => a.id - b.id); renderAll(); }, fail);
db.collection('promos').onSnapshot(s => { promos = s.docs.map(d => d.data()); renderAll(); }, fail);
db.collection('settings').doc('shop').onSnapshot(d => {
  if (d.exists) settings = d.data();
  if (map) { map.remove(); map = null; marker = null; pin = null; }
  fillSettings(); renderCart();
  if ($('cartModal').classList.contains('show')) { setupMap(); renderCart(); }
}, fail);

// ลูกค้าเป็นคนส่งออเดอร์เข้ามา จึงต้องกรองข้อมูลก่อนแสดง (กันโค้ดแฝง)
const num = v => Number(v) || 0;
const cleanOrder = o => ({ ...o, id:num(o.id), total:num(o.total), discount:num(o.discount), delivery:num(o.delivery),
  status: Object.hasOwn(STATUS, o.status) ? o.status : 'ใหม่',
  lines: (o.lines || []).map(l => ({ name:l.name, qty:num(l.qty) })) });

// ใส่ข้อมูลตัวอย่างครั้งแรกเมื่อแอดมินเข้าระบบ
async function seed() {
  const shop = db.collection('settings').doc('shop');
  if ((await shop.get()).exists) return;
  const batch = db.batch();
  SAMPLE_MENU.forEach(m => batch.set(db.collection('menu').doc(String(m.id)), m));
  SAMPLE_PROMOS.forEach(p => batch.set(db.collection('promos').doc(p.code), p));
  batch.set(shop, SAMPLE_SETTINGS);
  await batch.commit();
}

auth.onAuthStateChanged(user => {
  isAdmin = !!user;
  if (stopOrders) { stopOrders(); stopOrders = null; }
  orders = [];
  if (user) {
    stopOrders = db.collection('orders').orderBy('id', 'desc').onSnapshot(
      s => { orders = s.docs.map(d => cleanOrder(d.data())); renderAdmin(); seed().catch(fail); },
      () => { alert('บัญชีนี้ไม่มีสิทธิ์แอดมิน'); auth.signOut(); });
  }
  showMode(); renderAll();
});

// ===== เริ่มทำงาน =====
Object.keys(CATEGORIES).forEach(c => { $('filter').add(new Option(c, c)); $('category').add(new Option(c, c)); });
$('search').addEventListener('input', renderShop);
$('filter').addEventListener('change', renderShop);
showMode(); renderShop(); renderCart(); renderAdmin();
