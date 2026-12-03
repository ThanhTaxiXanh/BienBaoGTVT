'use strict';

/* ------------------------------------------------------------------ *
 *  Biển báo giao thông Việt Nam – lấy SVG trên Wikimedia Commons
 *  rồi đóng gói thành một tệp .zip (SVG + JSON + CSV)
 * ------------------------------------------------------------------ */

const API_ENDPOINT = 'https://commons.wikimedia.org/w/api.php';
const ROOT_CATEGORY = 'Category:SVG road signs in Vietnam';
const MAX_DEPTH = 4;
const BATCH_SIZE = 40;
const PAGE_SIZE = 60;
const CONCURRENCY = 4;

const ZIP_NAME = 'bien-bao-giao-thong-viet-nam.zip';
const JSON_NAME = 'bien-bao-giao-thong-viet-nam.json';
const CSV_NAME = 'bien-bao-giao-thong-viet-nam.csv';
const TXT_NAME = 'lien-ket-svg-viet-nam.txt';

/* Thứ tự ưu tiên khi đoán nhóm từ tên thể loại của Commons */
const GROUP_RULES = [
  [['prohibitory'], 'Biển báo cấm'],
  [['warning'], 'Biển báo nguy hiểm và cảnh báo'],
  [['mandatory'], 'Biển hiệu lệnh'],
  [['priority'], 'Biển báo ưu tiên'],
  [['additional'], 'Biển phụ'],
  [['special regulation', 'regulatory'], 'Biển quy định'],
  [['indication', 'information'], 'Biển chỉ dẫn'],
];

/* Đoán nhóm theo tiền tố mã biển khi thể loại không nói rõ */
const PREFIX_RULES = [
  ['IE', 'Biển chỉ dẫn'],
  ['DP', 'Biển phụ'],
  ['RE', 'Biển quy định'],
  ['SG', 'Biển chỉ dẫn'],
  ['SH', 'Biển chỉ dẫn'],
  ['P', 'Biển báo cấm'],
  ['W', 'Biển báo nguy hiểm và cảnh báo'],
  ['R', 'Biển hiệu lệnh'],
  ['I', 'Biển chỉ dẫn'],
  ['S', 'Biển phụ'],
];

/* ----------------------------- DOM -------------------------------- */

const $ = (id) => document.getElementById(id);
const ui = {
  search: $('search'),
  group: $('group'),
  btnZip: $('btnZip'),
  btnJson: $('btnJson'),
  btnCsv: $('btnCsv'),
  btnTxt: $('btnTxt'),
  status: $('status'),
  bar: $('bar'),
  list: $('list'),
  more: $('more'),
  statFiles: $('statFiles'),
  statGroups: $('statGroups'),
  statShown: $('statShown'),
};

/* ---------------------------- Trạng thái --------------------------- */

const state = {
  records: [],
  filtered: [],
  visible: 0,
  errors: [],
};

/* ----------------------------- Tiện ích ---------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function setStatus(text, kind) {
  ui.status.textContent = text;
  ui.status.className = 'status' + (kind ? ' ' + kind : '');
}

function setProgress(done, total) {
  if (!total) {
    ui.bar.hidden = true;
    return;
  }
  ui.bar.hidden = false;
  ui.bar.max = total;
  ui.bar.value = done;
}

/* --------------------------- Commons API --------------------------- */

async function api(params) {
  const body = new URLSearchParams();
  body.set('format', 'json');
  body.set('formatversion', '2');
  body.set('origin', '*');
  Object.keys(params).forEach((key) => {
    body.set(key, params[key]);
  });

  const res = await fetch(API_ENDPOINT, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  if (!res.ok) throw new Error('Commons API lỗi HTTP ' + res.status);

  const data = await res.json();
  if (data.error) throw new Error(data.error.info || 'Commons API báo lỗi');
  return data;
}

/* Duyệt hết cây thể loại, chỉ đi sâu vào các thể loại có chữ "Vietnam" */
async function collectTitles(onProgress) {
  const seen = new Set();
  const titles = [];
  const queue = [{ category: ROOT_CATEGORY, depth: 0 }];

  while (queue.length) {
    const node = queue.shift();
    let cont = null;
    let guard = 0;

    do {
      const params = {
        action: 'query',
        list: 'categorymembers',
        cmtitle: node.category,
        cmlimit: '500',
        cmtype: 'file|subcat',
      };
      if (cont) params.cmcontinue = cont;

      const data = await api(params);
      const members = (data.query && data.query.categorymembers) || [];

      for (const member of members) {
        if (member.ns === 6) {
          if (!seen.has(member.title)) {
            seen.add(member.title);
            titles.push(member.title);
            onProgress(titles.length);
          }
        } else if (
          member.ns === 14 &&
          node.depth < MAX_DEPTH &&
          /vietnam|việt nam/i.test(member.title)
        ) {
          queue.push({ category: member.title, depth: node.depth + 1 });
        }
      }

      cont = (data.continue && data.continue.cmcontinue) || null;
      guard += 1;
      if (guard > 20) break;
      await sleep(100);
    } while (cont);
  }

  return titles;
}

/* Lấy URL + mô tả + thể loại cho từng tệp (theo lô) */
async function fetchMetadata(titles, onProgress) {
  const pages = new Map();

  for (let i = 0; i < titles.length; i += BATCH_SIZE) {
    const chunk = titles.slice(i, i + BATCH_SIZE);
    const data = await api({
      action: 'query',
      prop: 'imageinfo|categories',
      titles: chunk.join('|'),
      iiprop: 'url|size|extmetadata',
      cllimit: '500',
    });

    const list = (data.query && data.query.pages) || [];
    for (const page of list) {
      if (!page || page.missing) continue;
      pages.set(page.title, page);
    }

    onProgress(Math.min(i + BATCH_SIZE, titles.length), titles.length);
    await sleep(120);
  }

  return pages;
}

/* --------------------------- Phân tích ----------------------------- */

function parseTitle(title) {
  const fileName = title.replace(/^File:/, '');
  let rest = fileName
    .replace(/\.svg$/i, '')
    .replace(/^Vietnam\s+road\s+sign\s*/i, '')
    .trim();

  let code = rest;
  let qcvn = '';

  const paren = rest.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (paren) {
    code = paren[1].trim();
    qcvn = paren[2].trim();
  } else {
    const bare = rest.match(/^(.*?)[\s_]+(QCVN.*)$/i);
    if (bare) {
      code = bare[1].trim();
      qcvn = bare[2].trim();
    }
  }

  return { fileName, code: code || rest, qcvn };
}

function htmlToText(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

const VIETNAMESE_HINT =
  /[ăâđêôơưạảãáàằẳẵắầẩẫấậệẻẽếềểễỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹý]|^Biển\b|^Bien\b|^Đường\b/i;

function looksVietnamese(text) {
  return VIETNAMESE_HINT.test(text || '');
}

function splitBilingual(raw) {
  const text = (raw || '').trim();
  if (!text) return { vi: '', en: '' };

  const markers = [];
  const enMatch = /English\s*:/i.exec(text);
  const viMatch = /(Tiếng\s*Việt|Tieng\s*Viet|Vietnamese)\s*:/i.exec(text);
  if (enMatch) markers.push({ type: 'en', start: enMatch.index, end: enMatch.index + enMatch[0].length });
  if (viMatch) markers.push({ type: 'vi', start: viMatch.index, end: viMatch.index + viMatch[0].length });
  markers.sort((a, b) => a.start - b.start);

  if (!markers.length) {
    return looksVietnamese(text) ? { vi: text, en: '' } : { vi: '', en: text };
  }

  let vi = '';
  let en = '';
  markers.forEach((marker, index) => {
    const next = markers[index + 1] ? markers[index + 1].start : text.length;
    const value = text
      .slice(marker.end, next)
      .replace(/^[\s–—:-]+/, '')
      .replace(/[\s.;,]+$/, '')
      .trim();
    if (marker.type === 'en' && !en) en = value;
    if (marker.type === 'vi' && !vi) vi = value;
  });

  const head = text.slice(0, markers[0].start).trim();
  if (!vi && !en) {
    return looksVietnamese(head) ? { vi: head, en: '' } : { vi: '', en: head };
  }
  return { vi, en };
}

function metaValue(extmetadata, key) {
  const item = extmetadata && extmetadata[key];
  if (!item) return '';
  const value = item.value == null ? '' : item.value;
  return String(value);
}

function groupFromCategories(categories) {
  const relevant = categories
    .map((c) => String(c).toLowerCase())
    .filter((c) => c.includes('vietnam') || c.includes('việt nam'));

  for (const rule of GROUP_RULES) {
    const keys = rule[0];
    const label = rule[1];
    if (relevant.some((category) => keys.some((key) => category.includes(key)))) {
      return label;
    }
  }
  return '';
}

function groupFromPrefix(code) {
  const upper = String(code || '').toUpperCase();
  for (const rule of PREFIX_RULES) {
    if (upper.startsWith(rule[0])) return rule[1];
  }
  return 'Khác';
}

function commonsPage(title) {
  return 'https://commons.wikimedia.org/wiki/' + title.replace(/ /g, '_');
}

function thumbUrl(fileName) {
  return (
    'https://commons.wikimedia.org/wiki/Special:FilePath/' +
    encodeURIComponent(fileName) +
    '?width=160'
  );
}

function buildRecord(page, index) {
  const title = page.title;
  const info = (page.imageinfo && page.imageinfo[0]) || {};
  const extmetadata = info.extmetadata || {};
  const parsed = parseTitle(title);

  const descriptionRaw = htmlToText(metaValue(extmetadata, 'ImageDescription'));
  const names = splitBilingual(descriptionRaw);

  let code = parsed.code;
  if (!/[0-9]/.test(code)) {
    const numbered = descriptionRaw.match(
      /Số hiệu biển báo\s*:\s*([0-9]+[A-Za-z]?(?:[-.][0-9]+)?)/i
    );
    if (numbered) code = numbered[1];
  }

  const categories = (page.categories || []).map((c) => c.title || '');
  const group = groupFromCategories(categories) || groupFromPrefix(code);

  return {
    stt: index + 1,
    ma_bien: code,
    ma_qcvn: parsed.qcvn,
    ten_tieng_viet: names.vi,
    ten_tieng_anh: names.en,
    nhom: group,
    the_loai_commons: categories
      .filter((c) => /road sign|biển báo/i.test(c))
      .join(' | '),
    mo_ta_goc: descriptionRaw,
    ten_tep: parsed.fileName,
    duong_dan_trong_zip: 'svg/' + parsed.fileName,
    trang_commons: commonsPage(title),
    url_svg: info.url || '',
    giay_phep: htmlToText(metaValue(extmetadata, 'LicenseShortName')),
    tac_gia: htmlToText(metaValue(extmetadata, 'Artist')),
    ngay: htmlToText(metaValue(extmetadata, 'DateTimeOriginal')),
    kich_thuoc_byte: info.size || 0,
    loi: '',
  };
}

/* --------------------------- Tải SVG ------------------------------ */

async function fetchBytes(url) {
  if (!url) throw new Error('không có URL');
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
}

async function downloadAllSvg(records, onProgress) {
  const payloads = [];
  const queue = records.slice();
  let done = 0;

  const worker = async () => {
    while (queue.length) {
      const record = queue.shift();
      try {
        const bytes = await fetchBytes(record.url_svg);
        payloads.push({ name: record.duong_dan_trong_zip, data: bytes });
      } catch (err) {
        record.loi = String((err && err.message) || err);
        if (!state.errors.includes(record.ten_tep)) state.errors.push(record.ten_tep);
      } finally {
        done += 1;
        onProgress(done, records.length);
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  payloads.sort((a, b) => a.name.localeCompare(b.name));
  return payloads;
}

/* ------------------------------ ZIP ------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new TextEncoder().encode(String(value == null ? '' : value));
}

/** ZIP không nén (stored) – đủ cho vài trăm tệp SVG nhỏ. */
function buildZip(entries) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xffff;
  const dosDate =
    (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = toBytes(entry.data);
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);      // version needed
    lv.setUint16(6, 0x0800, true);  // UTF-8 flag
    lv.setUint16(8, 0, true);       // stored
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    locals.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);      // version made by
    cv.setUint16(6, 20, true);      // version needed
    cv.setUint16(8, 0x0800, true);  // UTF-8 flag
    cv.setUint16(10, 0, true);      // stored
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);      // extra
    cv.setUint16(32, 0, true);      // comment
    cv.setUint16(34, 0, true);      // disk
    cv.setUint16(36, 0, true);      // internal attrs
    cv.setUint32(38, 0, true);      // external attrs
    cv.setUint32(42, offset, true); // local header offset
    central.set(nameBytes, 46);
    centrals.push(central);

    offset += local.length + data.length;
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const central of centrals) centralSize += central.length;

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralStart, true);
  ev.setUint16(20, 0, true);

  return new Blob([...locals, ...centrals, end], { type: 'application/zip' });
}

/* --------------------------- JSON / CSV ---------------------------- */

function buildJson(records) {
  return {
    tieu_de: 'Biển báo giao thông Việt Nam (định dạng SVG)',
    mo_ta: 'Hình ảnh biển báo giao thông Việt Nam dạng SVG kèm mô tả, lấy từ Wikimedia Commons.',
    nguon: 'Wikimedia Commons – ' + ROOT_CATEGORY,
    nguon_url: 'https://commons.wikimedia.org/wiki/Category:SVG_road_signs_in_Vietnam',
    quy_chuan_tham_chieu: 'QCVN 41:2019/BGTVT (và các bản QCVN 41:2016/BGTVT, QCVN 41:2024/BGTVT)',
    tong_so: records.length,
    so_loi: records.filter((r) => r.loi).length,
    xuat_luc: new Date().toISOString(),
    ghi_chu_giay_phep:
      'Mỗi tệp có giấy phép riêng, xem trường "giay_phep"; phần lớn là CC BY-SA 4.0 hoặc PD Vietnam Government.',
    bien_bao: records,
  };
}

const CSV_COLUMNS = [
  ['stt', 'STT'],
  ['ma_bien', 'Mã biển'],
  ['ma_qcvn', 'QCVN'],
  ['ten_tieng_viet', 'Tên tiếng Việt'],
  ['ten_tieng_anh', 'Tên tiếng Anh'],
  ['nhom', 'Nhóm'],
  ['ten_tep', 'Tên tệp'],
  ['duong_dan_trong_zip', 'Đường dẫn trong ZIP'],
  ['url_svg', 'URL SVG'],
  ['trang_commons', 'Trang Commons'],
  ['giay_phep', 'Giấy phép'],
  ['tac_gia', 'Tác giả'],
  ['ngay', 'Ngày'],
  ['kich_thuoc_byte', 'Kích thước (byte)'],
  ['mo_ta_goc', 'Mô tả gốc (Commons)'],
  ['loi', 'Lỗi tải (nếu có)'],
];

function csvCell(value) {
  return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
}

function buildCsv(records) {
  const lines = [CSV_COLUMNS.map((column) => csvCell(column[1])).join(',')];
  for (const record of records) {
    lines.push(CSV_COLUMNS.map((column) => csvCell(record[column[0]])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function buildLinkList(records) {
  const lines = [
    'DANH SÁCH LIÊN KẾT TẢI TRỰC TIẾP – BIỂN BÁO GIAO THÔNG VIỆT NAM (SVG)',
    'Nguồn: Wikimedia Commons – ' + ROOT_CATEGORY,
    'Xuất lúc: ' + new Date().toISOString(),
    'Số tệp: ' + records.length,
    '',
  ];
  for (const record of records) {
    lines.push(
      [record.ma_bien, record.ten_tieng_viet || record.ten_tep]
        .filter(Boolean)
        .join(' – ') + ': ' + (record.url_svg || record.trang_commons)
    );
  }
  return lines.join('\n') + '\n';
}

/* ---------------------------- Lưu tệp ----------------------------- */

function isIos() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/* Tải xuống: trình duyệt trong app thường bỏ qua thẻ tải xuống,
   nên vừa bấm tải vừa thử bảng chia sẻ (có giới hạn thời gian để không bị treo). */
async function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, 60000);

  if (!navigator.canShare) return false;

  try {
    const file = new File([blob], fileName, {
      type: blob.type || 'application/octet-stream',
    });
    if (!navigator.canShare({ files: [file] })) return false;

    const outcome = await Promise.race([
      navigator.share({ files: [file], title: fileName }).then(() => 'shared'),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 8000)),
    ]);
    return outcome === 'shared';
  } catch (err) {
    return false;
  }
}

/* ---------------------------- Giao diện ---------------------------- */

function updateStats() {
  const groups = new Set(state.records.map((r) => r.nhom).filter(Boolean));
  ui.statFiles.textContent = String(state.records.length);
  ui.statGroups.textContent = String(groups.size);
  ui.statShown.textContent = String(state.filtered.length);
}

function fillGroupOptions() {
  const groups = Array.from(new Set(state.records.map((r) => r.nhom).filter(Boolean))).sort(
    (a, b) => a.localeCompare(b, 'vi')
  );
  ui.group.innerHTML =
    '<option value="">Tất cả nhóm</option>' +
    groups.map((group) => '<option value="' + esc(group) + '">' + esc(group) + '</option>').join('');
}

function applyFilter() {
  const term = ui.search.value.trim().toLowerCase();
  const group = ui.group.value;

  state.filtered = state.records.filter((record) => {
    if (group && record.nhom !== group) return false;
    if (!term) return true;
    return [
      record.ma_bien,
      record.ten_tieng_viet,
      record.ten_tieng_anh,
      record.nhom,
      record.ten_tep,
    ]
      .join(' ')
      .toLowerCase()
      .includes(term);
  });

  resetList();
}

function cardMarkup(record) {
  const preview = record.ten_tep ? thumbUrl(record.ten_tep) : '';
  const title = record.ten_tieng_viet || record.ten_tieng_anh || record.ma_bien;
  const english = record.ten_tieng_viet && record.ten_tieng_anh ? record.ten_tieng_anh : '';
  const license = record.giay_phep ? '<span class="badge">' + esc(record.giay_phep) + '</span>' : '';
  const group = record.nhom ? '<span class="badge">' + esc(record.nhom) + '</span>' : '';
  const link = record.url_svg
    ? '<a href="' + esc(record.url_svg) + '" target="_blank" rel="noopener">Tải SVG</a>'
    : '';
  const commons = '<a href="' + esc(record.trang_commons) + '" target="_blank" rel="noopener">Commons</a>';
  const error = record.loi ? '<span class="badge" style="color:#ff9ea1">Lỗi tải</span>' : '';

  return (
    '<li class="card">' +
    '<div class="thumb">' +
    (preview
      ? '<img data-src="' + esc(preview) + '" alt="' + esc(title) + '" loading="lazy" decoding="async">'
      : '') +
    '</div>' +
    '<div class="body">' +
    '<div class="code">' + esc(record.ma_bien || '—') + '</div>' +
    '<div class="vi">' + esc(title) + '</div>' +
    (english ? '<div class="en">' + esc(english) + '</div>' : '') +
    '<div class="meta">' + group + license + error + link + commons + '</div>' +
    '</div>' +
    '</li>'
  );
}

const lazyObserver =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const img = entry.target;
            if (img.dataset.src) {
              img.src = img.dataset.src;
              delete img.dataset.src;
            }
            lazyObserver.unobserve(img);
          });
        },
        { rootMargin: '400px' }
      )
    : null;

function renderList() {
  const next = state.visible + PAGE_SIZE;
  const slice = state.filtered.slice(state.visible, next);
  state.visible = Math.min(next, state.filtered.length);

  if (!state.visible && !state.filtered.length) {
    ui.list.innerHTML =
      '<li class="card" style="grid-template-columns:1fr">' +
      '<div class="body"><div class="vi">Không tìm thấy biển báo nào khớp.</div></div></li>';
  } else {
    const markup = slice.map(cardMarkup).join('');
    ui.list.insertAdjacentHTML('beforeend', markup);

    const images = ui.list.querySelectorAll('img[data-src]');
    images.forEach((img) => {
      if (lazyObserver) lazyObserver.observe(img);
      else img.src = img.dataset.src;
    });
  }

  ui.more.hidden = state.visible >= state.filtered.length;
  ui.statShown.textContent = String(state.filtered.length);
}

function resetList() {
  ui.list.innerHTML = '';
  state.visible = 0;
  renderList();
}

function updateButtons() {
  const ready = state.records.length > 0;
  ui.btnZip.disabled = !ready;
  ui.btnJson.disabled = !ready;
  ui.btnCsv.disabled = !ready;
  ui.btnTxt.disabled = !ready;
}

/* ---------------------------- Tải ZIP ------------------------------ */

async function handleZip() {
  if (ui.btnZip.disabled) return;

  ui.btnZip.disabled = true;
  const records = state.records;
  state.errors = [];
  records.forEach((record) => {
    record.loi = '';
  });

  try {
    setStatus('Đang tải ' + records.length + ' tệp SVG từ Wikimedia…');
    setProgress(0, records.length);

    const payloads = await downloadAllSvg(records, (done, total) => {
      setProgress(done, total);
      setStatus('Đang tải SVG: ' + done + '/' + total);
    });

    if (!payloads.length) {
      throw new Error(
        'Không tải được tệp SVG nào. Trình duyệt có thể đã chặn tải từ upload.wikimedia.org (CORS).'
      );
    }

    setStatus('Đang tạo JSON, CSV và đóng gói ZIP…');
    setProgress(0, 0);

    const json = JSON.stringify(buildJson(records), null, 2);
    const csv = buildCsv(records);
    const readme = [
      'BIỂN BÁO GIAO THÔNG VIỆT NAM – GÓI SVG + MÔ TẢ',
      '',
      'Nguồn: Wikimedia Commons – ' + ROOT_CATEGORY,
      'Xuất lúc: ' + new Date().toISOString(),
      'Số tệp SVG: ' + records.length,
      'Số tệp tải lỗi: ' + records.filter((record) => record.loi).length,
      '',
      'Nội dung:',
      '  svg/                                  toàn bộ hình ảnh .svg',
      '  ' + JSON_NAME + '   mô tả dạng JSON',
      '  ' + CSV_NAME + '    mô tả dạng CSV (UTF-8, mở bằng Excel/Numbers)',
      '  ' + TXT_NAME + '    danh sách liên kết tải trực tiếp',
      '',
      'Mỗi tệp có giấy phép riêng (trường "giay_phep" trong JSON/CSV):',
      'phần lớn là CC BY-SA 4.0 hoặc PD Vietnam Government.',
      'Vui lòng giữ ghi công tác giả và giấy phép khi dùng lại.',
    ].join('\n');

    const entries = [
      { name: 'README.txt', data: readme },
      { name: JSON_NAME, data: json },
      { name: CSV_NAME, data: csv },
      { name: TXT_NAME, data: buildLinkList(records) },
      ...payloads,
    ];

    const zip = buildZip(entries);
    setStatus('Đang lưu ' + ZIP_NAME + ' (' + Math.round(zip.size / 1024) + ' KB)…');

    await saveBlob(zip, ZIP_NAME);

    const failed = records.filter((record) => record.loi).length;
    setStatus(
      'Xong: ' + payloads.length + '/' + records.length + ' tệp SVG' +
        (failed ? ' (' + failed + ' tệp lỗi)' : '') + '.',
      'ok'
    );
  } catch (err) {
    setStatus('Lỗi: ' + ((err && err.message) || err), 'error');
  } finally {
    setProgress(0, 0);
    updateButtons();
  }
}

/* --------------------------- Nút tải khác -------------------------- */

async function handleJson() {
  setStatus('Đang tạo JSON…');
  await saveBlob(
    new Blob([JSON.stringify(buildJson(state.records), null, 2)], {
      type: 'application/json',
    }),
    JSON_NAME
  );
  setStatus('Đã tạo ' + JSON_NAME + '.', 'ok');
}

async function handleCsv() {
  setStatus('Đang tạo CSV…');
  await saveBlob(new Blob([buildCsv(state.records)], { type: 'text/csv;charset=utf-8' }), CSV_NAME);
  setStatus('Đã tạo ' + CSV_NAME + '.', 'ok');
}

async function handleTxt() {
  setStatus('Đang tạo danh sách liên kết…');
  await saveBlob(
    new Blob([buildLinkList(state.records)], { type: 'text/plain;charset=utf-8' }),
    TXT_NAME
  );
  setStatus('Đã tạo ' + TXT_NAME + '.', 'ok');
}

/* ----------------------------- Khởi động --------------------------- */

async function main() {
  try {
    setStatus('Đang lấy danh sách tệp từ Wikimedia Commons…');
    setProgress(0, 0);

    const titles = await collectTitles((count) => {
      setStatus('Đã tìm thấy ' + count + ' tệp SVG…');
    });

    if (!titles.length) throw new Error('Không tìm thấy tệp SVG nào trong thể loại.');

    setStatus('Đang lấy mô tả cho ' + titles.length + ' tệp…');
    setProgress(0, titles.length);

    const pages = await fetchMetadata(titles, (done, total) => {
      setProgress(done, total);
      setStatus('Đang lấy mô tả: ' + done + '/' + total);
    });

    state.records = titles
      .map((title) => pages.get(title))
      .filter(Boolean)
      .map((page, index) => buildRecord(page, index));

    fillGroupOptions();
    state.filtered = state.records.slice();
    resetList();
    updateStats();
    updateButtons();
    setStatus(
      'Sẵn sàng: ' + state.records.length + ' biển báo. Bấm “Tải ZIP” để lấy toàn bộ SVG + JSON + CSV.',
      'ok'
    );
  } catch (err) {
    setStatus('Lỗi: ' + ((err && err.message) || err), 'error');
    ui.btnZip.disabled = true;
    ui.btnJson.disabled = true;
    ui.btnCsv.disabled = true;
    ui.btnTxt.disabled = true;
  }
}

/* ----------------------------- Sự kiện ----------------------------- */

ui.search.addEventListener('input', applyFilter);
ui.group.addEventListener('change', applyFilter);
ui.btnZip.addEventListener('click', handleZip);
ui.btnJson.addEventListener('click', handleJson);
ui.btnCsv.addEventListener('click', handleCsv);
ui.btnTxt.addEventListener('click', handleTxt);
ui.more.addEventListener('click', renderList);

main();
