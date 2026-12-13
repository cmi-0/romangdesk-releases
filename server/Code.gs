const RD_SRC = 'https://raw.githubusercontent.com/cmi-0/romangdesk-releases/HEAD/server/';
const RD_SHELL = 2;
const RD_CHECK_MS = 6 * 3600e3;
const RD_CHUNK = 8000;
var RD_ = { ver: '', slot: '', err: '', files: {} };

function rdNum_(v) { const p = String(v || '0').split('.'); return (Number(p[0]) || 0) * 1e6 + (Number(p[1]) || 0) * 1e3 + (Number(p[2]) || 0); }
function rdPack_(s) { return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(s, 'text/plain', 'rd.txt')).getBytes()); }
function rdUnpack_(b64) { return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip', 'rd.gz')).getDataAsString('UTF-8'); }

function rdRead_(all, slot, name) {
  const meta = JSON.parse(all['rdsrc.' + slot + '.meta'] || 'null');
  if (!meta || !meta.files || !meta.files[name]) return null;
  let b64 = '';
  for (let i = 0; i < meta.files[name]; i++) b64 += all['rdsrc.' + slot + '.' + name + '.' + i] || '';
  return rdUnpack_(b64);
}
function rdWrite_(P, slot, ver, got) {
  const all = P.getProperties(), out = {}, files = {};
  Object.keys(all).forEach(function (k) { if (k.indexOf('rdsrc.' + slot + '.') === 0) P.deleteProperty(k); });
  Object.keys(got).forEach(function (name) {
    const b64 = rdPack_(got[name]); let n = 0;
    for (let i = 0; i < b64.length; i += RD_CHUNK) out['rdsrc.' + slot + '.' + name + '.' + (n++)] = b64.slice(i, i + RD_CHUNK);
    files[name] = n;
  });
  out['rdsrc.' + slot + '.meta'] = JSON.stringify({ ver: ver, files: files, at: Date.now() });
  P.setProperties(out);
}
function rdChannel_() { return PropertiesService.getScriptProperties().getProperty('rdsrc.channel') === 'next' ? 'next' : ''; }
function rdFetch_(name, v, dir) {
  const r = UrlFetchApp.fetch(RD_SRC + (dir || '') + encodeURIComponent(name) + '?v=' + encodeURIComponent(v || Date.now()), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error(name + '을(를) 받지 못했습니다 (' + r.getResponseCode() + ')');
  return r.getContentText();
}

function rdUpdate_(force, down) {
  const P = PropertiesService.getScriptProperties(), all = P.getProperties();
  if (!force && Date.now() - Number(all['rdsrc.at'] || 0) < RD_CHECK_MS) return { ok: true, changed: false };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: '다른 업데이트가 진행 중입니다' };
  try {
    const cur = all['rdsrc.cur'] || '', curMeta = JSON.parse(all['rdsrc.' + cur + '.meta'] || 'null'), from = curMeta ? curMeta.ver : '';

    let dir = rdChannel_() === 'next' ? 'next/' : '', meta = null;
    if (dir) { try { meta = JSON.parse(rdFetch_('version.json', '', dir)); } catch (e) { dir = ''; } }
    if (!meta) meta = JSON.parse(rdFetch_('version.json'));
    P.setProperty('rdsrc.at', String(Date.now()));
    if (!meta || !meta.version) throw new Error('최신 버전 정보가 이상합니다');
    if (from && (down ? meta.version === from : rdNum_(meta.version) <= rdNum_(from))) return { ok: true, changed: false, from: from, to: from };
    if (!force && all['rdsrc.bad'] === meta.version) return { ok: true, changed: false, from: from, to: from };
    const names = (meta.files && meta.files.length ? meta.files : ['core.gs', 'Dialog.html']), got = {};
    names.forEach(function (n) { got[n] = rdFetch_(n, meta.version, dir); });
    const core = got['core.gs'] || '';
    if (core.indexOf("const VERSION = '" + meta.version + "'") < 0) throw new Error('받은 서버 코드가 ' + meta.version + ' 버전이 아닙니다');
    new Function(core);
    const slot = cur === 'a' ? 'b' : 'a';
    rdWrite_(P, slot, meta.version, got);
    P.setProperty('rdsrc.cur', slot); P.deleteProperty('rdsrc.bad');
    return { ok: true, changed: true, from: from, to: meta.version };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  } finally { lock.releaseLock(); }
}

function rdFile_(name) {
  if (name in RD_.files) return RD_.files[name];
  try { RD_.files[name] = RD_.slot ? rdRead_(PropertiesService.getScriptProperties().getProperties(), RD_.slot, name) : null; } catch (e) { RD_.files[name] = null; }
  return RD_.files[name];
}
function rdInfo_() { return { shell: RD_SHELL, ver: RD_.ver, slot: RD_.slot, err: RD_.err, channel: rdChannel_() }; }

function rdSetup() {
  const r = rdUpdate_(true);
  if (!r.ok && !RD_.ver) throw new Error('서버 코드를 받지 못했습니다: ' + r.error);
  rdBoot_();
  if (typeof prepareFiles === 'function') prepareFiles();
  try { if (typeof setupAll_ === 'function') setupAll_(); } catch (e) { Logger.log('탭 만들기는 건너뜀 (시트 커스텀 메뉴 로망데스크 → 시트 준비하기로 하십시오): ' + e); }
  Logger.log('로망데스크 서버 ' + (RD_.ver || '?') + ' 준비 끝 (탭도 만들었습니다). 이제 배포 → 새 배포(웹 앱)를 하십시오. 이미 배포했다면 배포 관리 → 새 버전으로 배포.');
}

function rdBoot_() {
  const P = PropertiesService.getScriptProperties();
  try { rdUpdate_(false); } catch (e) {}
  let all = P.getProperties();
  if (!all['rdsrc.cur']) { try { rdUpdate_(true); } catch (e) {} all = P.getProperties(); }
  const cur = all['rdsrc.cur'];
  if (!cur) { RD_.err = '서버 코드를 아직 받지 못했습니다'; return; }
  const order = [cur, cur === 'a' ? 'b' : 'a'];
  for (let i = 0; i < order.length; i++) {
    const slot = order[i];
    try {
      const src = rdRead_(all, slot, 'core.gs');
      if (!src) continue;
      (0, eval)(src);
      RD_.ver = JSON.parse(all['rdsrc.' + slot + '.meta']).ver; RD_.slot = slot; RD_.files = {};
      if (i > 0) {
        const bad = JSON.parse(all['rdsrc.' + cur + '.meta'] || '{}').ver || '';
        P.setProperty('rdsrc.cur', slot); if (bad) P.setProperty('rdsrc.bad', bad);
      }
      return;
    } catch (e) { RD_.err = String(e && e.message || e); }
  }
}

function doGet() { return ContentService.createTextOutput(JSON.stringify({ ok: false, error: '서버 코드를 받지 못했습니다. 시트의 커스텀 메뉴 로망데스크 → 서버 다시 받기를 눌러 주십시오. ' + RD_.err })).setMimeType(ContentService.MimeType.JSON); }
function doPost() { return doGet(); }
function onOpen() {
  SpreadsheetApp.getUi().createMenu('로망데스크').addItem('서버 다시 받기', 'rdMenuFetch').addToUi();
}
function rdMenuFetch() {
  const r = rdUpdate_(true), ui = SpreadsheetApp.getUi();
  ui.alert('로망데스크', r.ok ? '서버 코드를 받았습니다 (' + (r.to || '') + '). 시트를 새로고침하면 메뉴가 모두 보입니다.' : '받지 못했습니다: ' + r.error + '\n인터넷 연결을 확인하고 다시 눌러 주십시오.', ui.ButtonSet.OK);
}

rdBoot_();
