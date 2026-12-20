/**
 * SMG 홈페이지 문의 접수 게시판 — Google Apps Script (구글 시트 "SMG 홈페이지 문의 접수"에 붙여 사용)
 * 설정 방법: docs/inquiry-board-setup.md
 *
 * 탭 구성
 *  - 현황        : 수식으로 자동 계산 (견적·기술 문의 회신 대응 / 자료 다운로드 잠재 거래처)
 *  - 문의        : 견적문의 폼·채팅·자료 다운로드 신청. 열은 "머리글 이름"으로 찾으므로 열 순서를 바꿔도 됨
 *  - 다운로드 이력 : 카탈로그·자료 파일을 받을 때마다 한 줄 (연락처를 남긴 다운로드는 "구분 = 연락처 남김")
 *  - 관심 업체    : 문의·다운로드한 회사별 자동 정리 + 홈페이지·회사 정보 자동 채움 (사내 입력: 직급·직책·등급·영업 담당·메모)
 *  - 변경 로그    : 문의·다운로드 이력·관심 업체 탭에서 사람이 고친 내용과 관리자 화면의 상태 변경 기록
 *  - 설정        : 영업 담당자·직급·소속 팀, 제품 분류 → 담당 팀, 팀별 알림 메일(알림 팀·알림 메일)
 *
 * 회신 기한 관리 (입력 부담 최소화)
 *  - 사내 담당에 이름을 넣으면 "접수 확인" 시각이 자동 기록됨 (= 담당자가 문의를 인지함)
 *  - 진행 단계(견적 검토·견적 발송·협의 중·수주·진행 종료(고객 사유·당사 사유)·보류)는 선택 입력. 바꿀 때마다 변경 로그에 이력이 남음
 *  - 새 문의: 담당 팀 알림 메일로 즉시 안내 / 평일 아침: 담당 미지정·오늘 기한·기한 초과 건을 팀별로 메일 (installTriggers 1회 실행)
 *  - 회신 기한이 지났는데 회신일이 비어 있으면: 담당 팀 + 관리자에게 즉시 1회 메일 (1시간마다 확인, 08~19시. 팀 알림은 설정 탭에서 끌 수 있음)
 *  - 월요일 아침: 연락처를 남겼는데 "미연락"인 자료 다운로드 목록을 관리자에게 메일
 *  - 같은 내용 10분 내 재접수는 1건만 기록, 1시간에 새 문의 알림이 상한(기본 15건)을 넘으면 팀 알림을 멈추고 관리자에게 1회 경고 (스팸 대비)
 *  - 권한 관리 탭: 시트 공유(편집자·뷰어) 현황을 1시간마다 자동 갱신, 부여·해제·변경은 변경 로그에 기록
 *  - 운영 값(관리자 메일·알림 시각·기한 초과 알림 시간대·알림 상한)·진행 단계·회신 기한 영업일·휴무일은 설정 탭에서 직접 변경 (코드 수정 불필요)
 * 모든 탭은 "머리글 이름"으로 열을 찾으므로 열 순서를 바꿔도 됨 (머리글 글자는 바꾸지 말 것)
 *
 * 조회 비밀키(TOKEN)는 "프로젝트 설정 → 스크립트 속성"의 TOKEN 에 저장 (저장소·대화에 적지 말 것)
 */
const NOTIFY_EMAIL = '';                      // (선택) 접수 때마다 알림 받을 메일
const SHEET = '문의', DL_SHEET = '다운로드 이력', CL_SHEET = '관심 업체', LOG_SHEET = '변경 로그';
// 홈페이지에서 들어오는 값 → 문의 탭 머리글
const FIELDS = { time: '접수일시', status: '상태', source: '경로', type: '유형', company: '회사명', name: '담당자', title: '직급·직책', phone: '연락처', email: '이메일', product: '관심제품', qty: '수량/납기', items: '견적품목', message: '내용', lang: '언어', page: '페이지', subject: '제목', category: '제품 분류' };
// 홈페이지 제품 카테고리 id → 시트 표기 (설정 탭 "제품 분류 → 담당 팀" 표와 같은 이름)
const CAT = { temperature: '온도센서', thermowell: '써모웰', heater: '히터', pressure: '압력 트랜스미터', 'cable-bushing': '케이블 부싱', feedthrough: '피드스루' };
function catName_(v) { return String(v || '').split(',').map((x) => CAT[x.trim()] || x.trim()).filter(Boolean).join(', '); }
// 제품을 고르지 않은 문의: 제목·견적품목·내용의 키워드로 제품 분류를 추정 (2개까지 공동 담당, 3개 이상·무관이면 비움 → 관리자 확인)
const CAT_WORDS = [['온도센서', /열전대|thermocouple|\brtd\b|pt\s?-?(100|1000)\b|온도\s*센서|온도계|temperature\s*(sensor|probe)|\btr\d{2}\b/i], ['써모웰', /써모웰|thermowell|thermo\s?well|보호관/i], ['히터', /히터|heater|히팅|heating/i],
  ['압력 트랜스미터', /압력\s*(트랜스미터|센서|전송기)|pressure\s*(transmitter|sensor)|트랜스미터|transmitter/i], ['케이블 부싱', /부싱|bushing|글랜드|gland/i], ['피드스루', /피드\s?스루|feed\s?-?through/i]];
function guessCat_(d) {
  const txt = [d.subject, d.items, d.message, d.product].filter(Boolean).join('\n');
  const hit = CAT_WORDS.filter((w) => w[1].test(txt)).map((w) => w[0]);
  return hit.length >= 1 && hit.length <= 2 ? hit.join(', ') : '';
}
const KEYS = Object.keys(FIELDS), LABELS = KEYS.map((k) => FIELDS[k]);
const NA_STAGE = /^해당 없음/; // 진행 단계 "해당 없음(영업 제안·스팸)" → 상태 완료, 알림·지표 제외
const REPLIED_STAGES = ['견적 발송', '협의 중', '수주', '진행 종료(고객 사유)', '진행 종료(당사 사유)', '실주']; // 기본값. 설정 탭 "진행 단계·회신으로 봄" 표가 있으면 그 표를 따름
const H = { owner: '사내 담당', memo: '처리 메모', replied: '회신일', next: '다음 조치일', updated: '최종 업데이트', ack: '접수 확인', stage: '진행 단계', due: '회신 기한', team: '담당 팀' };
const SET_SHEET = '설정';
// 아래 값은 기본값. 설정 탭 "운영 설정 · 값" 표에 같은 항목이 있으면 그 값을 씀 (코드 수정 없이 시트에서 변경)
const REMIND_HOUR = 9, WATCH_FROM = 8, WATCH_TO = 19, MAIL_CAP = 15, DUP_SEC = 600;
const CFG = { admin: '관리자 메일', remind: '아침 알림 시각(시)', from: '기한 초과 알림 시작(시)', to: '기한 초과 알림 종료(시)', cap: '1시간 알림 상한(건)', overTeam: '기한 초과 시 담당 팀에도 알림', dlMail: '다운로드 알림 메일', sender: '알림 발신자 이름', mkt: '마케팅 지표 시트 주소' };
const DL_LABELS = ['일시', '회사명', '담당자', '연락처', '이메일', '자료명', '구분', '후속 상태', '사내 담당', '메모', '받은 페이지', '언어', '유입 경로', '파일', '관심 제품', '담당 팀'];
const CL_LABELS = ['회사명', '구분', '홈페이지', '회사 정보', '고객 담당자', '직급·직책', '연락처', '이메일', '문의 수', '자료 다운로드 수', '최근 문의 유형', '관심제품', '첫 접촉일', '최근 접촉일', '등급', '영업 담당', '메모', '키', '담당 팀', '정렬'];
// 무료 메일 주소는 회사 홈페이지를 알 수 없으므로 제외
const FREE_MAIL = /@(gmail|naver|daum|hanmail|nate|kakao|hotmail|outlook|live|yahoo|icloud|me|korea|empas|paran|chol|dreamwiz)\./i;
const LOG_LABELS = ['일시', '시트', '셀', '회사명', '항목', '이전 값', '새 값', '수정자', '경로'];
const ACL_SHEET = '권한 관리', ACL_LABELS = ['구글 계정', '이름', '소속', '권한', '상태', '부여 확인일', '해제 확인일', '메모'];

function token_() { const p = PropertiesService.getScriptProperties().getProperty('TOKEN'); return p && p.length >= 12 ? p : ''; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function clean_(v, max) { // 수식 주입 방지 + 길이 제한
  let s = v == null ? '' : String(v).slice(0, max || 5000);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}
function header_(sh, labels, color) {
  sh.getRange(1, 1, 1, labels.length).setValues([labels]).setFontWeight('bold').setFontColor('#ffffff').setBackground(color || '#14213d')
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
  sh.setFrozenRows(1); sh.setRowHeight(1, 40);
}
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_() { let sh = ss_().getSheetByName(SHEET); if (!sh) { sh = ss_().insertSheet(SHEET); header_(sh, LABELS); } return sh; }
// 머리글 이름 → 열 번호(1부터). 없으면 0
function cols_(sh) { const m = {}; sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].forEach((v, i) => { const k = String(v).trim(); if (k && !m[k]) m[k] = i + 1; }); return m; }
// 다음 빈 행: 접수일시 열 기준 (수식 열의 빈 결과에 영향받지 않음)
function nextRowBy_(sh, c, label) { const col = c[label] || 1, n = sh.getLastRow(); if (n < 2) return 2; let last = 1; sh.getRange(2, col, n - 1, 1).getValues().forEach((r, i) => { if (r[0] !== '' && r[0] !== null) last = i + 2; }); return last + 1; }
function nextRow_(sh, c) { const col = c[FIELDS.time] || 1, n = sh.getLastRow(); if (n < 2) return 2; const v = sh.getRange(2, col, n - 1, 1).getValues(); let last = 1; v.forEach((r, i) => { if (r[0] !== '' && r[0] !== null) last = i + 2; }); return last + 1; }
function rowObj_(sh, c, r) { const vals = sh.getRange(r, 1, 1, sh.getLastColumn()).getValues()[0]; const o = {}; Object.keys(c).forEach((k) => { o[k] = vals[c[k] - 1]; }); return o; }

function dlSheet_() { let sh = ss_().getSheetByName(DL_SHEET); if (!sh) { sh = ss_().insertSheet(DL_SHEET); header_(sh, DL_LABELS, '#175cd3'); } return sh; }
function clSheet_() { let sh = ss_().getSheetByName(CL_SHEET); if (!sh) { sh = ss_().insertSheet(CL_SHEET); header_(sh, CL_LABELS, '#067647'); } return sh; }
// 머리글 이름으로 한 행 쓰기 (수식 열·없는 열은 건너뜀)
function writeRow_(sh, c, r, obj) { Object.keys(obj).forEach((h) => { const col = c[h]; if (col && obj[h] !== undefined) sh.getRange(r, col).setValue(obj[h]); }); }
function aclSheet_() { let sh = ss_().getSheetByName(ACL_SHEET); if (!sh) { sh = ss_().insertSheet(ACL_SHEET); header_(sh, ACL_LABELS, '#7a2e8e'); } return sh; }
function logSheet_() { let sh = ss_().getSheetByName(LOG_SHEET); if (!sh) { sh = ss_().insertSheet(LOG_SHEET); header_(sh, LOG_LABELS, '#667085'); } return sh; }
function log_(sheet, a1, company, item, before, after, who, via) {
  try { logSheet_().appendRow([new Date(), sheet, a1, clean_(company, 200), item, clean_(before, 500), clean_(after, 500), who || '', via]); } catch (err) {}
}

// 회사 식별 키: 공백·법인 표기 제거 후 소문자
// ── 알림 메일 ──
// 담당 팀 칸에 여러 팀(쉼표·/·· 구분)을 적으면 공동 담당 → 팀 이름 목록
function teamsOf_(s) { return String(s || '').split(/\s*[,/·]\s*/).map((x) => x.trim()).filter(Boolean); }
// ── 설정 탭 운영 설정 (사람이 시트에서 바꾸는 값) ──
function cfg_() { // 매번 시트에서 읽음 (바꾼 값이 바로 반영)
  const m = {};
  try {
    const sh = ss_().getSheetByName(SET_SHEET);
    if (sh && sh.getLastRow() > 1) { const c = cols_(sh), k = c['운영 설정'], v = c['값'];
      if (k && v) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach((r) => { const key = String(r[k - 1]).trim(); if (key) m[key] = r[v - 1]; }); }
  } catch (err) {}
  return m;
}
function cfgNum_(key, def, lo, hi) { const raw = cfg_()[key], n = Number(raw); return String(raw === undefined ? '' : raw).trim() !== '' && isFinite(n) && n >= lo && n <= hi ? Math.floor(n) : def; }
function repliedStages_() { // 설정 탭 "진행 단계" 표에서 "회신으로 봄" 체크된 단계
  try {
    const sh = ss_().getSheetByName(SET_SHEET), c = cols_(sh), s = c['진행 단계'], f = c['회신으로 봄'];
    if (s && f && sh.getLastRow() > 1) { const l = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().filter((r) => String(r[s - 1]).trim() && r[f - 1] === true).map((r) => String(r[s - 1]).trim()); if (l.length) return l; }
  } catch (err) {}
  return REPLIED_STAGES;
}
// 설정 탭 "제품 분류 → 담당 팀" 표로 관심 제품(쉼표 구분)의 담당 팀 찾기 (공동 담당 포함). 없으면 "제품 미선택 문의 담당 팀"
function catTeams_(names) {
  const want = String(names || '').split(/\s*,\s*/).filter(Boolean), out = [];
  try {
    const sh = ss_().getSheetByName(SET_SHEET), c = cols_(sh), k = c['제품 분류'], t1 = c['담당 팀'], t2 = c['담당 팀 2'];
    if (k && t1 && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach((r) => {
      if (want.indexOf(String(r[k - 1]).trim()) >= 0) [r[t1 - 1], t2 ? r[t2 - 1] : ''].forEach((x) => { x = String(x || '').trim(); if (x && out.indexOf(x) < 0) out.push(x); });
    });
  } catch (err) {}
  return out.join(', ') || String(cfg_()['제품 미선택 문의 담당 팀'] || '').trim();
}
// 문의 탭 정렬 (1시간마다): 신규 → 처리중 (회신 기한 빠른 순) → 완료 (최근 접수 순) → 해당 없음. 숨김 열 "정렬"에 순위 값 기록
// 이미 순서가 맞으면 아무것도 하지 않음 (입력 중인 행이 움직이지 않도록)
function sortInquiries_() {
  const sh = sheet_(), c = cols_(sh), n = nextRow_(sh, c) - 2;
  if (n < 2 || !c['정렬'] || !c[FIELDS.status] || !c[FIELDS.time]) return;
  const day = (d) => (d instanceof Date ? Math.floor(d.getTime() / 86400000) : 0);
  const vals = sh.getRange(2, 1, n, sh.getLastColumn()).getValues();
  const keys = vals.map((v) => {
    const st = String(v[c[FIELDS.status] - 1] || ''), na = NA_STAGE.test(String(c[H.stage] ? v[c[H.stage] - 1] : ''));
    const rank = na ? 4 : st === '완료' ? 3 : st === '처리중' ? 2 : 1;
    const due = day(c[H.due] ? v[c[H.due] - 1] : null) || 99998, at = day(v[c[FIELDS.time] - 1]);
    return [rank * 100000 + (rank <= 2 ? due : 99999 - at)];
  });
  const old = vals.map((v) => [v[c['정렬'] - 1]]);
  if (JSON.stringify(old) !== JSON.stringify(keys)) sh.getRange(2, c['정렬'], n, 1).setValues(keys);
  let sorted = true; for (let i = 1; i < keys.length; i++) if (keys[i][0] < keys[i - 1][0]) { sorted = false; break; }
  if (sorted) return;
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return; // 접수 중이면 다음 정시에
  try {
    const f = sh.getFilter();
    if (f) f.sort(c['정렬'], true); else sh.getRange(2, 1, n, sh.getLastColumn()).sort({ column: c['정렬'], ascending: true });
  } finally { lock.releaseLock(); }
}
// 관심 업체 정렬·숨김 (1시간마다): 1 견적·문의 → 2 자료 다운로드 → 3 실제 고객 아님(문의 "해당 없음" 회사·다운로드 "정보 오류" 이메일), 같은 그룹은 최근 접촉일 최신순
function sortClients_() {
  const sh = clSheet_(), c = cols_(sh), n = sh.getLastRow() - 1;
  if (n < 2 || !c['정렬'] || !c['회사명']) return;
  const na = {}, bad = {};
  const q = sheet_(), qc = cols_(q), qn = nextRow_(q, qc) - 2;
  if (qn > 0) q.getRange(2, 1, qn, q.getLastColumn()).getValues().forEach((v) => { if (NA_STAGE.test(String(v[qc[H.stage] - 1] || ''))) na[key_(v[qc[FIELDS.company] - 1])] = 1; });
  const dl = dlSheet_(), dc = cols_(dl), dn = nextRowBy_(dl, dc, '일시') - 2;
  if (dn > 0 && dc['후속 상태'] && dc['이메일']) dl.getRange(2, 1, dn, dl.getLastColumn()).getValues().forEach((v) => { if (/^정보 오류/.test(String(v[dc['후속 상태'] - 1] || ''))) bad[String(v[dc['이메일'] - 1] || '').toLowerCase().trim()] = 1; });
  const rng = sh.getRange(2, 1, n, sh.getLastColumn()), vals = rng.getValues();
  const rank = vals.map((v) => {
    if (!String(v[c['회사명'] - 1] || '').trim()) return [''];
    const em = c['이메일'] ? String(v[c['이메일'] - 1] || '').toLowerCase().trim() : '';
    if (na[key_(v[c['회사명'] - 1])] || (em && bad[em])) return [3];
    return [c['문의 수'] && Number(v[c['문의 수'] - 1]) > 0 ? 1 : 2];
  });
  const old = vals.map((v) => [v[c['정렬'] - 1]]);
  if (JSON.stringify(old) !== JSON.stringify(rank)) sh.getRange(2, c['정렬'], n, 1).setValues(rank);
  const f = sh.getFilter();
  if (f) { // 필터가 켜져 있으면 필터 정렬 + "3(실제 고객 아님)" 숨김 다시 적용
    if (c['최근 접촉일']) f.sort(c['최근 접촉일'], false);
    f.sort(c['정렬'], true);
    f.setColumnFilterCriteria(c['정렬'], SpreadsheetApp.newFilterCriteria().setHiddenValues(['3']).build());
  } else {
    const specs = [{ column: c['정렬'], ascending: true }]; if (c['최근 접촉일']) specs.push({ column: c['최근 접촉일'], ascending: false });
    rng.sort(specs);
  }
}
// 관심 업체 "담당 팀": 비어 있을 때만 채움 (사람이 바꾼 값 유지)
function clTeam_(company, team) {
  try {
    const k = key_(company); if (!k || !team) return;
    const sh = clSheet_(), c = cols_(sh); if (!c['담당 팀'] || !c['키'] || sh.getLastRow() < 2) return;
    const keys = sh.getRange(2, c['키'], sh.getLastRow() - 1, 1).getValues().map((r) => r[0]), i = keys.indexOf(k);
    if (i >= 0 && !String(sh.getRange(i + 2, c['담당 팀']).getValue()).trim()) sh.getRange(i + 2, c['담당 팀']).setValue(team);
  } catch (err) {}
}
function notifyAdmin_() {
  const v = String(cfg_()[CFG.admin] || '').split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(',');
  return v || NOTIFY_EMAIL || PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAIL') || '';
}
function teamMails_() { // 설정 탭 "알림 팀"·"알림 사용"·"알림 메일 1~5" 표 → { 영업1팀: 'a@x.com,b@x.com' }
  const sh = ss_().getSheetByName(SET_SHEET), m = {}; if (!sh || sh.getLastRow() < 2) return m;
  const c = cols_(sh), t = c['알림 팀'], use = c['알림 사용'];
  const es = Object.keys(c).filter((h) => /^알림 메일/.test(h)).map((h) => c[h]); if (!t || !es.length) return m;
  // "알림 메일", "알림 메일 1~5" 열 모두 읽음. 한 칸에 여러 메일(쉼표·세미콜론·줄바꿈)·같은 팀 여러 줄도 합침 (중복 제거)
  // "알림 사용" 열이 있으면 체크된 줄만 발송 (체크 해제 = 보류)
  sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach((v) => {
    const k = String(v[t - 1]).trim(); if (!k) return;
    if (use && v[use - 1] !== true) return;
    es.forEach((e) => String(v[e - 1]).split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).forEach((x) => {
      const l = m[k] ? m[k].split(',') : []; if (l.indexOf(x) < 0) l.push(x); m[k] = l.join(',');
    }));
  });
  return m;
}
function kday_(d) { return '일월화수목금토'.charAt(Number(Utilities.formatDate(d, Session.getScriptTimeZone(), 'u')) % 7); } // 요일 한글 (u: 1=월 … 7=일)
function fmtD_(d) { return d instanceof Date ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'MM-dd') + '(' + kday_(d) + ')' : String(d || ''); }
// 알림 메일 보낸 사람 이름 (발신 주소는 시트 소유 계정으로 고정됨). 설정 탭 운영 설정 "알림 발신자 이름"으로 변경 가능
// 휴대폰 화면 주소: 설정 탭 운영 설정 "휴대폰 화면 주소"에 배포 B 웹앱 주소를 넣으면 알림·보고 메일 끝에 링크가 붙음 (코드에는 주소를 두지 않음)
const CFG_MOBILE = '휴대폰 화면 주소';
function mobileLink_() {
  try { const u = String(cfg_()[CFG_MOBILE] || '').trim().replace(/[?#].*$/, ''); return /^https:\/\/script\.google\.com\/[A-Za-z0-9_\-\/.]+$/.test(u) ? u + '?view=m' : ''; } catch (err) { return ''; }
}
function mail_(to, subject, body) {
  if (!to) return false;
  let name = 'SMG 홈페이지 문의'; try { name = String(cfg_()[CFG.sender] || '').trim() || name; } catch (err) {}
  const ml = /^\[(주의|주간 보고)\]/.test(String(subject)) ? '' : mobileLink_(); // 관리자용 오류 메일에는 붙이지 않음
  if (ml) body = String(body) + '\n\n📱 휴대폰에서 보기·입력: ' + ml;
  try { MailApp.sendEmail({ to: to, subject: String(subject).slice(0, 200), body: body, name: name }); return true; } catch (err) { return false; }
}
// 문의 탭은 1시간마다 정렬되어 행 번호가 바뀌므로, 메일 링크는 현황 탭으로 연결 (현황에서 회사명 클릭 → 해당 행)
function boardLink_() { const b = ss_().getSheetByName('현황'); return ss_().getUrl() + '#gid=' + (b ? b.getSheetId() : sheet_().getSheetId()); }
function rowLink_(r) { return boardLink_(); }
function stampAck_(sh, c, r, o) { // 사내 담당이 처음 들어오면 접수 확인 시각 기록
  if (c[H.ack] && o[H.owner] && !o[H.ack]) sh.getRange(r, c[H.ack]).setValue(new Date());
}

function key_(company) { return String(company || '').replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|co\.?,?\s*ltd\.?|inc\.?|corp\.?|corporation/gi, '').replace(/[\s.,·\-_()]/g, '').toLowerCase(); }
// 관심 업체 갱신: 회사명이 있을 때만. kind = 'inquiry' | 'download'. 새 회사면 true 반환
function upsertClient_(d, kind, when) {
  const k = key_(d.company); if (!k) return false;
  const sh = clSheet_(), c = cols_(sh), t = when || new Date(), kc = c['키'];
  const n = sh.getLastRow(), keys = n > 1 && kc ? sh.getRange(2, kc, n - 1, 1).getValues().map((r) => r[0]) : [];
  const idx = keys.indexOf(k);
  if (idx < 0) {
    let r = 2; if (n > 1) { const a = sh.getRange(2, c['회사명'], n - 1, 1).getValues(); a.forEach((x, i) => { if (x[0] !== '') r = i + 3; }); }
    const email = String(d.email || ''), dom = !FREE_MAIL.test(email) && email.indexOf('@') > 0 ? email.split('@')[1].toLowerCase() : '';
    writeRow_(sh, c, r, { '회사명': clean_(d.company, 200), '고객 담당자': clean_(d.name, 100), '직급·직책': clean_(d.title, 60), '연락처': clean_(d.phone, 50), '이메일': clean_(email, 200),
      '홈페이지': dom ? 'https://' + (dom.split('.').length === 2 || /\.(co|or|go|ac|ne)\.kr$/.test(dom) && dom.split('.').length === 3 ? 'www.' : '') + dom : '',
      '문의 수': kind === 'inquiry' ? 1 : 0, '자료 다운로드 수': kind === 'download' ? 1 : 0, '최근 문의 유형': kind === 'inquiry' ? clean_(d.type, 60) : '',
      '관심제품': clean_(d.product, 200), '첫 접촉일': t, '최근 접촉일': t, '키': k });
    return r;
  }
  const r = idx + 2, o = rowObj_(sh, c, r), up = {};
  if (d.name) up['고객 담당자'] = clean_(d.name, 100);
  if (d.title) up['직급·직책'] = clean_(d.title, 60);
  if (d.phone) up['연락처'] = clean_(d.phone, 50);
  if (d.email) up['이메일'] = clean_(d.email, 200);
  if (!o['첫 접촉일'] || t < o['첫 접촉일']) up['첫 접촉일'] = t;
  if (!o['최근 접촉일'] || t > o['최근 접촉일']) up['최근 접촉일'] = t;
  if (kind === 'inquiry') { up['문의 수'] = (Number(o['문의 수']) || 0) + 1; if (d.type) up['최근 문의 유형'] = clean_(d.type, 60); }
  if (kind === 'download') up['자료 다운로드 수'] = (Number(o['자료 다운로드 수']) || 0) + 1;
  if (d.product) up['관심제품'] = clean_(d.product, 200);
  writeRow_(sh, c, r, up);
  return false;
}
// 홈페이지 첫 화면의 제목·설명으로 "회사 정보" 채우기 (비어 있을 때만)
function enrich_(r) {
  try {
    const sh = clSheet_(), c = cols_(sh), o = rowObj_(sh, c, r), url = String(o['홈페이지'] || '');
    if (!url || o['회사 정보']) return;
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: false });
    if (res.getResponseCode() >= 400) { sh.getRange(r, c['홈페이지']).setNote('홈페이지 확인 필요 (응답 ' + res.getResponseCode() + ')'); return; }
    const raw = res.getBlob(); let html = raw.getDataAsString('UTF-8');
    if (/charset=["']?euc-kr/i.test(html) || html.indexOf('\uFFFD') >= 0) html = raw.getDataAsString('EUC-KR');
    const pick = (re) => { const m = html.match(re); return m ? m[1].replace(/\s+/g, ' ').trim() : ''; };
    const title = pick(/<title[^>]*>([^<]{1,200})<\/title>/i);
    const desc = pick(/<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]*content=["']([^"']{1,400})/i) || pick(/<meta[^>]+content=["']([^"']{1,400})["'][^>]*(?:name|property)=["'](?:og:)?description/i);
    const info = [title, desc].filter(Boolean).join(' — ').slice(0, 300);
    if (info) sh.getRange(r, c['회사 정보']).setValue(clean_(info, 300) + ' (자동)');
  } catch (err) {}
}
/** 한 번만 실행 가능: 회사 정보가 빈 관심 업체를 홈페이지에서 채움 */
function enrichAll() { const sh = clSheet_(); for (let r = 2; r <= sh.getLastRow(); r++) enrich_(r); }

function doPost(e) {
  let d = {};
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false }); }
  if (d.website || d.botcheck) return json_({ ok: true }); // 스팸 봇 차단용 숨은 칸
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  let newRow = 0, inq = null, dlNote = null;
  try {
    const now = new Date();
    if (d.kind === 'download') { // 자료 다운로드 이력 (연락처 없이도 기록)
      if (!d.file) return json_({ ok: false });
      d.product = catName_(d.product); const team = d.product ? catTeams_(d.product) : '';
      const dl = dlSheet_(), c = cols_(dl), r = nextRowBy_(dl, c, '일시'), who = !!(d.company || d.email);
      writeRow_(dl, c, r, { '일시': now, '회사명': clean_(d.company, 200), '담당자': clean_(d.name, 100), '연락처': clean_(d.phone, 50), '이메일': clean_(d.email, 200),
        '자료명': clean_(d.title, 200), '구분': who ? '연락처 남김' : '익명', '후속 상태': who ? '미연락' : '', '받은 페이지': clean_(d.page, 200), '언어': clean_(d.lang, 5), '유입 경로': clean_(d.ref, 300), '파일': clean_(d.file, 300), '관심 제품': clean_(d.product, 200), '담당 팀': team });
      newRow = upsertClient_(Object.assign({}, d, { title: '' }), 'download', now); // title = 자료명 (직급·직책 아님)
      clTeam_(d.company, team);
      if (who) dlNote = { d: Object.assign({ team: team }, d), r: r, sh: dl };
    } else {
      if (!d.company && !d.email && !d.message) return json_({ ok: false });
      if (d.source === 'download') return json_({ ok: true }); // 다운로드 신청은 위 "다운로드 이력"으로만 기록 (문의 탭은 견적·기술 문의 전용)
      if (isDup_(d)) return json_({ ok: true, dup: true }); // 같은 내용 연속 접수(새로고침·스팸) 1건만
      let guessed = ''; if (!catName_(d.category)) { guessed = guessCat_(d); if (guessed) d.category = guessed; } // 제품 미선택 → 키워드로 추정
      const sh = sheet_(), c = cols_(sh), r = nextRow_(sh, c);
      KEYS.forEach((k) => {
        const col = c[FIELDS[k]]; if (!col) return;
        sh.getRange(r, col).setValue(k === 'time' ? now : k === 'status' ? '신규' : k === 'source' ? clean_(d.source || 'form') : k === 'category' ? clean_(catName_(d.category), 100) : clean_(d[k]));
      });
      if (c[H.updated]) sh.getRange(r, c[H.updated]).setValue(now);
      newRow = upsertClient_(d, 'inquiry', now); clTeam_(d.company, catTeams_(catName_(d.category)));
      inq = { sh: sh, c: c, r: r };
      try { const o0 = rowObj_(sh, c, r); histAdd_(o0, '홈페이지 ' + (String(o0[FIELDS.type] || '문의')) + ' 접수' + (o0[FIELDS.product] || o0[FIELDS.items] ? ' — ' + String(o0[FIELDS.items] || o0[FIELDS.product]).slice(0, 60) : '') + (guessed ? ' · 제품 자동 분류(키워드): ' + guessed : ''), '', d.source === 'chat' ? '홈페이지 채팅' : '홈페이지'); } catch (err) {} // 진행 이력: 접수 기록
    }
  } finally { lock.releaseLock(); }
  if (inq) { try { newInquiryMail_(inq.sh, inq.c, inq.r); } catch (err) {} } // 담당 팀·관리자 알림
  if (dlNote) { try { downloadMail_(dlNote); } catch (err) {} } // 연락처 남긴 자료 다운로드 → 관리자 알림
  if (newRow) enrich_(newRow); // 새 업체: 홈페이지 정보 채우기 (잠금 해제 후)
  return json_({ ok: true });
}

// 상태 변경 규칙 (시트 직접 수정·관리자 화면 공통). 문제가 없으면 빈 문자열
function statusRule_(o, st) {
  if (st === '처리중' && !o[H.owner]) return '처리중으로 바꾸기 전에 "사내 담당"을 입력하세요';
  if (st === '완료') {
    const miss = [H.owner, H.memo, H.replied].filter((h) => !o[h]);
    if (miss.length) return '완료 전에 ' + miss.map((h) => '"' + h + '"').join('·') + '을(를) 입력하세요';
  }
  return '';
}

function doGet(e) {
  const p = (e && e.parameter) || {}, tk = token_();
  if (p.view === 'm') return mobileView_(); // 휴대폰 조회 화면 (아래 mobileView_ 참고)
  if (!tk || p.token !== tk) return json_({ ok: false, error: '비밀키 불일치' });
  const sh = sheet_(), c = cols_(sh);
  if (p.action === 'status') {
    const r = parseInt(p.row, 10), st = String(p.status || '');
    if (!(r >= 2 && r <= sh.getLastRow()) || ['신규', '처리중', '완료'].indexOf(st) < 0) return json_({ ok: false, error: '잘못된 요청' });
    const o = rowObj_(sh, c, r), err = statusRule_(o, st);
    if (err) return json_({ ok: false, error: err + ' (구글 시트에서 입력)' });
    sh.getRange(r, c[FIELDS.status]).setValue(st);
    stampAck_(sh, c, r, o);
    if (c[H.updated]) sh.getRange(r, c[H.updated]).setValue(new Date());
    log_(SHEET, sh.getRange(r, c[FIELDS.status]).getA1Notation(), o[FIELDS.company], FIELDS.status, o[FIELDS.status], st, '', '관리자 화면');
    return json_({ ok: true });
  }
  const n = nextRow_(sh, c) - 2;
  const all = n > 0 ? sh.getRange(2, 1, n, sh.getLastColumn()).getValues() : [];
  const extra = { owner: H.owner, memo: H.memo, replied: H.replied, next: H.next, due: '회신 기한', check: '확인 필요', ack: H.ack, stage: H.stage, team: H.team };
  const rows = all.map((v, i) => {
    const o = { row: i + 2 };
    KEYS.concat(Object.keys(extra)).forEach((k) => { const col = c[FIELDS[k] || extra[k]]; if (!col) return; const x = v[col - 1]; o[k] = x instanceof Date ? x.toISOString() : x; });
    return o;
  }).reverse().slice(0, 500);
  return json_({ ok: true, rows: rows, sheetUrl: ss_().getUrl() });
}

/** 시트를 사람이 고칠 때: 변경 로그 기록, 최종 업데이트 시각, 상태 변경 규칙 검사 */
function onEdit(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet(), name = sh.getName();
  if (name === VIEW_SHEET) { const rr = e.range.getRow(), cc = e.range.getColumn(); if ((rr === 2 || rr === 3) && (cc === 2 || cc === 4)) { try { buildHistoryView_(); } catch (err) {} } return; }
  if ([SHEET, CL_SHEET, DL_SHEET].indexOf(name) < 0 || e.range.getRow() < 2) return;
  const who = (e.user && e.user.getEmail && e.user.getEmail()) || '';
  const multi = e.range.getNumRows() > 1 || e.range.getNumColumns() > 1;
  const head = sh.getRange(1, e.range.getColumn(), 1, 1).getValue();
  if (name !== SHEET) {
    const cc = cols_(sh), company = cc['회사명'] ? sh.getRange(e.range.getRow(), cc['회사명']).getValue() : '';
    log_(name, e.range.getA1Notation(), company, multi ? '(여러 칸)' : head, multi ? '' : e.oldValue, multi ? '' : e.value, who, '시트 직접 수정');
    return;
  }
  const c = cols_(sh), r = e.range.getRow(), o = rowObj_(sh, c, r);
  // 진행 입력 칸(사내 담당·진행 단계·다음 조치일·회신일·처리 메모)은 PC의 📋 문의 관리 → 문의 상세에서만 입력 (휴대폰·직접 입력은 되돌림, 시트 소유자 제외)
  if (!multi && LOCK_FIELDS.indexOf(head) >= 0 && !isOwner_(who)) {
    const ov = e.oldValue;
    if (ov === undefined || ov === '') e.range.clearContent();
    else if ((head === H.next || head === H.replied) && /^\d+(\.\d+)?$/.test(String(ov))) { const d = new Date(1899, 11, 30); d.setDate(d.getDate() + Math.floor(Number(ov))); e.range.setValue(d); }
    else e.range.setValue(ov);
    log_(name, e.range.getA1Notation(), o[FIELDS.company], head, ov, e.value, who, '직접 입력 차단 (문의 상세에서 입력)');
    detailNudge_(true);
    return;
  }
  if (!multi && head === FIELDS.status && e.value) {
    const err = statusRule_(o, e.value);
    if (err) {
      e.range.setValue(e.oldValue || '신규');
      ss_().toast(err, '입력 필요 — 상태를 되돌렸습니다', 10);
      log_(name, e.range.getA1Notation(), o[FIELDS.company], '상태 변경 거부', e.oldValue, e.value, who, err);
      return;
    }
  }
  log_(name, e.range.getA1Notation(), o[FIELDS.company], multi ? '(여러 칸)' : head, multi ? '' : e.oldValue, multi ? '' : e.value, who, '시트 직접 수정');
  if (!multi && head === H.owner) stampAck_(sh, c, r, o);
  if (!multi && head === FIELDS.category && String(e.value || '') !== String(e.oldValue || '') && o[FIELDS.status] !== '완료') e.range.setNote(REASSIGN_NOTE + ' (' + (e.oldValue || '없음') + ' → ' + (e.value || '없음') + ')');
  const repBefore = head === H.replied ? '' : o[H.replied];
  const histHook = () => { if (multi || HIST_FIELDS.indexOf(head) < 0) return; try { const o2 = rowObj_(sh, c, r); histAdd_(o2, head === H.memo ? String(e.value || '') : '', userName_(who), '문의 탭 직접', !repBefore && o2[H.replied] ? o2[H.replied] : ''); } catch (err) {} };
  if (!multi && e.value && head === H.stage && NA_STAGE.test(e.value)) { closeNA_(sh, c, r, o, who); histHook(); detailNudge_(); return; }
  if (!multi && e.value && (head === H.replied || head === H.stage)) autoReplied_(sh, c, r, o, who, head === H.stage && repliedStages_().indexOf(e.value) >= 0, head === H.stage);
  histHook();
  if (!multi && DETAIL_FIELDS.indexOf(head) >= 0) detailNudge_();
  if (c[H.updated] && e.range.getColumn() !== c[H.updated]) sh.getRange(r, c[H.updated], e.range.getNumRows(), 1).setValue(new Date());
}

// 진행 자동화: 진행 단계를 고르거나 회신일을 넣으면 상태 "신규" → "처리중" (사내 담당이 있을 때)
//  + 회신으로 보는 단계(설정 탭 "회신으로 봄" 체크: 견적 발송·협의 중·수주·진행 종료)면 회신일이 비어 있을 때 오늘 날짜 → 회신 기한 알림에서 빠짐
// "해당 없음(영업 제안·스팸)": 고객 회신 대상 아님 → 상태 완료(규칙 예외), 처리 메모 자동, 회신 기한 알림·지표에서 제외
function closeNA_(sh, c, r, o, who) {
  if (c[H.memo] && !o[H.memo]) sh.getRange(r, c[H.memo]).setValue('해당 없음 처리 (영업 제안·스팸 등)');
  if (o[FIELDS.status] !== '완료') { sh.getRange(r, c[FIELDS.status]).setValue('완료'); log_(SHEET, sh.getRange(r, c[FIELDS.status]).getA1Notation(), o[FIELDS.company], FIELDS.status, o[FIELDS.status], '완료', who, '자동 (해당 없음)'); }
  ss_().toast('해당 없음으로 처리했습니다 (상태 완료, 알림·지표 제외).', '진행 처리', 6);
}
const FINAL_STAGES = /^(수주|진행 종료|실주)/; // 이 단계를 고르면 상태 자동 완료 (실주는 예전 이름, 기존 행 호환)
function autoReplied_(sh, c, r, o, who, fillReply, stageEdit) {
  const done = [];
  if (fillReply && c[H.replied] && !o[H.replied]) { const d = new Date(); d.setHours(0, 0, 0, 0); sh.getRange(r, c[H.replied]).setValue(d); log_(SHEET, sh.getRange(r, c[H.replied]).getA1Notation(), o[FIELDS.company], H.replied, '', fmtD_(d), who, '자동 (진행 단계: ' + o[H.stage] + ')'); done.push('회신일 오늘'); }
  if (fillReply && c[H.replied] && !o[H.replied]) o[H.replied] = new Date();
  if (stageEdit && FINAL_STAGES.test(String(o[H.stage])) && o[H.owner] && o[FIELDS.status] !== '완료') {
    sh.getRange(r, c[FIELDS.status]).setValue('완료'); log_(SHEET, sh.getRange(r, c[FIELDS.status]).getA1Notation(), o[FIELDS.company], FIELDS.status, o[FIELDS.status], '완료', who, '자동 (진행 단계: ' + o[H.stage] + ')'); done.push('상태 완료');
  } else if (o[FIELDS.status] === '신규' && o[H.owner]) { sh.getRange(r, c[FIELDS.status]).setValue('처리중'); log_(SHEET, sh.getRange(r, c[FIELDS.status]).getA1Notation(), o[FIELDS.company], FIELDS.status, '신규', '처리중', who, '자동 (진행 단계·회신)'); done.push('상태 처리중'); }
  if (done.length) ss_().toast(done.join(' · ') + ' 으로 자동 변경했습니다.' + (fillReply ? ' 회신일이 다르면 직접 고쳐 주세요.' : ''), '진행 처리', 6);
  else if (!o[H.owner] && o[FIELDS.status] === '신규') ss_().toast('"사내 담당"을 입력하면 상태가 처리중으로 바뀝니다.', '진행 처리', 6);
}

/**
 * 필요할 때 실행: "문의"·"다운로드 이력"으로 관심 업체의 문의 수·다운로드 수·접촉일을 다시 계산 (소급 반영).
 * 회사 행이 없으면 추가하고, 홈페이지·회사 정보·직급·등급·영업 담당·메모 등 직접 입력한 칸은 그대로 둠.
 */
function rebuildClients() {
  const sh = clSheet_(), c = cols_(sh), n = sh.getLastRow();
  if (n > 1) ['문의 수', '자료 다운로드 수'].forEach((h) => { if (c[h]) sh.getRange(2, c[h], n - 1, 1).setValue(0); });
  const items = [], q = sheet_(), qc = cols_(q), qn = nextRow_(q, qc) - 2;
  if (qn > 0) q.getRange(2, 1, qn, q.getLastColumn()).getValues().forEach((v) => {
    const o = {}; KEYS.forEach((k) => { const col = qc[FIELDS[k]]; o[k] = col ? v[col - 1] : ''; });
    const t = o.time instanceof Date ? o.time : new Date(o.time);
    if (o.source !== 'test' && o.source !== 'download' && !isNaN(t)) items.push({ d: o, kind: 'inquiry', t: t });
  });
  const dl = dlSheet_(), dc = cols_(dl), dn = nextRowBy_(dl, dc, '일시') - 2;
  if (dn > 0) dl.getRange(2, 1, dn, dl.getLastColumn()).getValues().forEach((v) => {
    const g = (h) => (dc[h] ? v[dc[h] - 1] : '');
    if (g('회사명')) items.push({ d: { company: g('회사명'), name: g('담당자'), phone: g('연락처'), email: g('이메일'), product: g('관심 제품') }, kind: 'download', t: new Date(g('일시')) });
  });
  items.sort((a, b) => a.t - b.t).forEach((it) => upsertClient_(it.d, it.kind, it.t));
}

// ── 스팸·중복 대비 ──
function cache_() { try { return CacheService.getScriptCache(); } catch (err) { return null; } }
function isDup_(d) {
  const cc = cache_(); if (!cc) return false;
  const raw = [d.company, d.email, d.phone, d.message].map((x) => String(x || '').trim().toLowerCase()).join('|');
  const key = 'dup_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, raw, Utilities.Charset.UTF_8));
  if (cc.get(key)) return true;
  cc.put(key, '1', DUP_SEC); return false;
}
function overCap_() { // 1시간(마지막 알림 기준) 동안 새 문의 알림 수가 상한을 넘으면 true
  const cc = cache_(); if (!cc) return false;
  const n = (Number(cc.get('mail_n')) || 0) + 1, cap = cfgNum_(CFG.cap, MAIL_CAP, 1, 1000); cc.put('mail_n', String(n), 3600);
  if (n === cap + 1) mail_(notifyAdmin_(), '[주의] 1시간 동안 새 문의 ' + cap + '건 초과 — 팀 알림 일시 중단',
    '짧은 시간에 문의가 몰려 담당 팀 알림 메일을 잠시 멈췄습니다. 스팸일 수 있으니 시트 "문의" 탭을 확인해 주세요.\n접수 기록은 계속 저장되며, 1시간 동안 새 문의가 없으면 알림이 다시 나갑니다.\n' + ss_().getUrl());
  return n > cap;
}

// ── 자료 다운로드(연락처 남김) 알림 → 관리자. 설정 탭 "다운로드 알림 메일" = 아니오 이면 끔 ──
function downloadMail_(x) {
  if (/^(아니오|아니요|no|off|미사용|x)$/i.test(String(cfg_()[CFG.dlMail] || '').trim())) return;
  const to = notifyAdmin_(); if (!to) return;
  const d = x.d, link = ss_().getUrl() + '#gid=' + x.sh.getSheetId() + '&range=A' + x.r;
  mail_(to, '[자료 다운로드] ' + (d.company || '') + ' — ' + (d.title || d.file || ''),
    ['홈페이지에서 연락처를 남기고 자료를 받았습니다.', '', '회사명: ' + (d.company || ''), '담당자: ' + (d.name || ''), '이메일: ' + (d.email || ''), '연락처: ' + (d.phone || ''),
     '자료: ' + (d.title || d.file || ''), '관심 제품: ' + (d.product || ''), '담당 팀: ' + (d.team || ''), '받은 페이지: ' + (d.page || ''), '', '▶ 후속 연락 후 "다운로드 이력" 탭의 후속 상태를 바꿔 주세요', link].join('\n'));
}

// ── 사용 매뉴얼 링크: 설정 탭 운영 설정 "사용 매뉴얼 주소" (새 문의 알림 메일·메뉴에 표시) ──
const CFG_MANUAL = '사용 매뉴얼 주소';
function manualUrl_() { try { const u = String(cfg_()[CFG_MANUAL] || '').trim(); return /^https:\/\//.test(u) ? u : ''; } catch (err) { return ''; } }
/** 메뉴 📋 문의 관리 → 📖 사용 매뉴얼 열기 */
function 사용매뉴얼열기() {
  const ui = SpreadsheetApp.getUi(), u = manualUrl_();
  if (!u) { ui.alert('설정 탭 운영 설정 "사용 매뉴얼 주소"가 비어 있습니다.'); return; }
  const q = JSON.stringify(u), a = u.replace(/"/g, '%22');
  ui.showModalDialog(HtmlService.createHtmlOutput('<div style="font-family:sans-serif;font-size:14px;padding:6px">' +
    '<a href="' + a + '" target="_blank" style="display:inline-block;background:#1d5fa8;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">📖 사용 매뉴얼 열기 (새 창)</a>' +
    '<p style="color:#666;font-size:12px">새 창이 자동으로 열리지 않으면 위 버튼을 누르세요.</p></div>' +
    '<script>try{var w=window.open(' + q + ',"_blank");if(w)google.script.host.close();}catch(e){}</script>').setWidth(360).setHeight(130), '📖 사용 매뉴얼');
}

// ── 새 문의 알림: 담당 팀(설정 탭 알림 메일) + 관리자(NOTIFY_EMAIL) ──
function newInquiryMail_(sh, c, r, reassign) {
  if (overCap_()) return;
  SpreadsheetApp.flush(); // 담당 팀·회신 기한 수식 계산
  const o = rowObj_(sh, c, r), team = String(o[H.team] || ''), mails = teamMails_();
  const to = teamsOf_(team).map((t) => mails[t]).concat(notifyAdmin_()).filter(Boolean).join(',');
  if (!to) return;
  const body = [reassign ? '제품 분류가 바뀌어 담당 팀이 재배정된 문의입니다. (' + reassign + ')' : '홈페이지 견적·기술 문의가 접수되었습니다.', '',
    '담당 팀: ' + (team || '(미지정 — 설정 탭 제품 분류 표 확인)'), '회신 기한: ' + fmtD_(o[H.due]),
    '회사명: ' + (o[FIELDS.company] || ''), '고객 담당자: ' + (o[FIELDS.name] || '') + (o[FIELDS.title] ? ' ' + o[FIELDS.title] : ''),
    '연락처: ' + (o[FIELDS.phone] || '(미기재)'), '이메일: ' + (o[FIELDS.email] || '(미기재)'),
    '유형: ' + (o[FIELDS.type] || ''), '제품 분류: ' + (o[FIELDS.category] || ''), '관심제품: ' + (o[FIELDS.product] || ''),
    ...(o[FIELDS.items] ? ['견적품목: ' + o[FIELDS.items]] : []), ...(o[FIELDS.qty] ? ['수량/납기: ' + o[FIELDS.qty]] : []), '', '내용:', String(o[FIELDS.message] || '').slice(0, 1500), '',
    '▶ 입력: 시트 상단 메뉴 📋 문의 관리 → 문의 상세 열기 (사내 담당·진행 단계·다음 조치일)', '▶ 현황 탭 (회사명을 누르면 해당 행으로 이동): ' + boardLink_(),
    ...(manualUrl_() ? ['▶ 사용 매뉴얼: ' + manualUrl_()] : [])].join('\n');
  mail_(to, (reassign ? '[담당 재배정] ' : '[견적 문의] ') + (o[FIELDS.company] || '') + ' — ' + (team || '담당 팀 미지정') + ' · 회신 기한 ' + fmtD_(o[H.due]), body);
}

// 문의 탭 "제품 분류"를 사람이 바꾸면 onEdit가 메모로 표시 → 1시간마다 새 담당 팀(+관리자)에 재배정 알림 (메일은 단순 onEdit에서 못 보냄)
const REASSIGN_NOTE = '담당 재배정 알림 대기';
function reassignWatch_() {
  const sh = sheet_(), c = cols_(sh), col = c[FIELDS.category], n = nextRow_(sh, c) - 2; if (!col || n < 1) return;
  const notes = sh.getRange(2, col, n, 1).getNotes();
  notes.forEach((x, i) => {
    const s = String(x[0] || ''); if (s.indexOf(REASSIGN_NOTE) !== 0) return;
    const r = i + 2; newInquiryMail_(sh, c, r, s.slice(REASSIGN_NOTE.length).replace(/^\s*\(|\)\s*$/g, '') || '제품 분류 변경');
    sh.getRange(r, col).setNote('담당 재배정 알림 발송 ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MM-dd HH:mm'));
  });
}

// ── 평일 아침 알림: 담당 미지정·오늘 기한·기한 초과 (팀별 + 관리자 전체) ──
function remindItems_() {
  const sh = sheet_(), c = cols_(sh), n = nextRow_(sh, c) - 2; if (n < 1) return [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return sh.getRange(2, 1, n, sh.getLastColumn()).getValues().map((v, i) => {
    const g = (h) => (c[h] ? v[c[h] - 1] : '');
    if (!g(FIELDS.time) || g(FIELDS.source) === 'download' || g(FIELDS.status) === '완료' || g(H.replied) || NA_STAGE.test(String(g(H.stage)))) return null;
    const due = g(H.due), d = due instanceof Date ? new Date(due.getFullYear(), due.getMonth(), due.getDate()) : null;
    const kind = d && d < today ? '⛔ 기한 초과' : d && +d === +today ? '⚠ 오늘 기한' : !g(H.owner) ? '담당 미지정' : '';
    if (!kind) return null;
    return { kind: kind, row: i + 2, at: g(FIELDS.time), team: String(g(H.team) || '(팀 미지정)'), company: g(FIELDS.company), due: fmtD_(due), owner: g(H.owner) || '미지정', stage: g(H.stage) || '' };
  }).filter(Boolean);
}
function remindBody_(items) {
  const order = ['⛔ 기한 초과', '⚠ 오늘 기한', '담당 미지정'];
  return order.map((k) => { const l = items.filter((x) => x.kind === k); if (!l.length) return '';
    return '■ ' + k + ' (' + l.length + '건)\n' + l.map((x) => ' - ' + x.company + ' | 회신 기한 ' + x.due + ' | ' + x.team + ' | 사내 담당 ' + x.owner + (x.stage ? ' | ' + x.stage : '')).join('\n'); })
    .filter(Boolean).join('\n\n') + '\n\n▶ 현황 탭에서 회사명을 누르면 해당 행으로 이동합니다\n' + boardLink_() + '\n\n회신 후 "회신일"을 넣으면 목록에서 빠집니다. 진행 단계 입력은 선택입니다.';
}
// ── 월요일 아침: 연락처 남긴 "미연락" 다운로드 → 관리자 ──
function downloadFollowupMail_() {
  const to = notifyAdmin_(); if (!to) return;
  const sh = dlSheet_(), c = cols_(sh), n = nextRowBy_(sh, c, '일시') - 2; if (n < 1) return;
  const g = (v, h) => (c[h] ? v[c[h] - 1] : '');
  const list = sh.getRange(2, 1, n, sh.getLastColumn()).getValues().map((v, i) => ({ v: v, row: i + 2 }))
    .filter((x) => g(x.v, '구분') === '연락처 남김' && g(x.v, '후속 상태') === '미연락');
  if (!list.length) return;
  const link = (r) => ss_().getUrl() + '#gid=' + sh.getSheetId() + '&range=A' + r;
  const body = list.map((x) => ' - ' + fmtD_(g(x.v, '일시')) + ' | ' + g(x.v, '회사명') + ' | ' + g(x.v, '담당자') + ' | ' + g(x.v, '이메일') + ' | ' + g(x.v, '자료명') + '\n   ' + link(x.row)).join('\n');
  mail_(to, '[다운로드 후속] 미연락 ' + list.length + '건', '연락처를 남기고 자료를 받았지만 아직 연락하지 않은 업체입니다. 연락 후 "후속 상태"를 바꿔 주세요.\n\n' + body);
}
// ── 업데이트 확인 요청 (독촉 아님): 처리 중인 문의의 진행 상황이 시트에 최신인지 확인 부탁 ──
// ① 다음 조치일 지남 ② 같은 상태로 오래 머묾(설정 탭 진행 단계 표 "확인 요청(일)", 단계 미입력은 7일) ③ 회신 후 진행 단계 미입력
// 기준 = 마지막 수정(최종 업데이트). 같은 건은 3일에 한 번만 포함. 사람이 행을 고치면 자동으로 빠짐
const NUDGE_EVERY = 3, NUDGE_NOSTAGE = 7;
function stageDays_() {
  const m = {};
  try {
    const sh = ss_().getSheetByName(SET_SHEET), c = cols_(sh), s = c['진행 단계'], d = c['확인 요청(일)'];
    if (s && d && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach((r) => { const k = String(r[s - 1]).trim(), n = Number(r[d - 1]); if (k && String(r[d - 1]).trim() !== '' && n > 0) m[k] = n; });
  } catch (err) {}
  return m;
}
function nudgeItems_() {
  const sh = sheet_(), c = cols_(sh), n = nextRow_(sh, c) - 2; if (n < 1) return [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = stageDays_(), p = PropertiesService.getScriptProperties();
  let sent = {}; try { sent = JSON.parse(p.getProperty('NUDGE_SENT') || '{}'); } catch (err) {}
  const day0 = (d) => (d instanceof Date ? new Date(d.getFullYear(), d.getMonth(), d.getDate()) : null), gap = (d) => Math.floor((today - d) / 86400000);
  const out = [], keep = {};
  sh.getRange(2, 1, n, sh.getLastColumn()).getValues().forEach((v, i) => {
    const g = (h) => (c[h] ? v[c[h] - 1] : '');
    if (!g(FIELDS.time) || g(FIELDS.source) === 'download' || g(FIELDS.status) === '완료' || NA_STAGE.test(String(g(H.stage)))) return;
    const stage = String(g(H.stage) || '').trim(), next = day0(g(H.next)), upd = day0(g(H.updated) || g(FIELDS.time)), why = [];
    if (next && next < today) why.push('다음 조치일(' + fmtD_(g(H.next)) + ') 지남');
    const lim = stage ? days[stage] : NUDGE_NOSTAGE;
    if (upd && lim && gap(upd) >= lim) why.push((stage ? '"' + stage + '" 상태' : '진행 단계 미입력') + ' ' + gap(upd) + '일째 변동 없음');
    if (g(H.replied) && !stage) why.push('회신일은 있으나 진행 단계 미입력');
    if (!why.length) return;
    const key = (g(FIELDS.time) instanceof Date ? g(FIELDS.time).getTime() : String(g(FIELDS.time))) + '|' + g(FIELDS.company), last = sent[key] ? new Date(sent[key]) : null;
    if (last && gap(last) < NUDGE_EVERY) { keep[key] = sent[key]; return; }
    keep[key] = today.toISOString();
    out.push({ row: i + 2, team: String(g(H.team) || '(팀 미지정)'), company: g(FIELDS.company), owner: g(H.owner) || '미지정', stage: stage || '미입력', why: why.join(', ') });
  });
  p.setProperty('NUDGE_SENT', JSON.stringify(keep));
  return out;
}
function nudgeBody_(items) {
  return ['확인 부탁드립니다. (독촉 메일이 아닙니다)', '아래 문의의 진행 상황이 시트에 최신으로 반영되어 있는지 확인해 주시고, 변동이 있으면 업데이트해 주세요.', '진행 단계·처리 메모를 수정하면 목록에서 빠집니다. 변동이 없다면 처리 메모에 "진행 상황 동일"만 남겨 주셔도 됩니다. 다음 조치일이 지난 건은 다음 조치일을 새로 넣어 주세요.', '',
    items.map((x) => ' - ' + x.company + ' | ' + x.team + ' | 사내 담당 ' + x.owner + ' | 진행 단계 ' + x.stage + '\n   확인 사유: ' + x.why).join('\n'), '', '▶ 현황 탭에서 회사명을 누르면 해당 행으로 이동합니다', boardLink_()].join('\n');
}
function nudgeMail_() {
  const items = nudgeItems_(); if (!items.length) return;
  const mails = teamMails_(), teams = {};
  items.forEach((x) => teamsOf_(x.team).forEach((t) => { (teams[t] = teams[t] || []).push(x); }));
  Object.keys(teams).forEach((t) => { if (mails[t]) mail_(mails[t], '[업데이트 확인 요청] ' + t + ' ' + teams[t].length + '건', nudgeBody_(teams[t])); });
  mail_(notifyAdmin_(), '[업데이트 확인 요청] 전체 ' + items.length + '건', nudgeBody_(items));
}
// ── 주간 보고 (월요일 아침): 시트 데이터로 한 장짜리 보고서(HTML)를 만들어 PDF로 첨부, 메일 본문은 짧게 ──
const WEEKLY_TAB = '보고', WEEKLY_CFG = '주간 보고 받는 사람', WEEKLY_MODE = '주간 보고 발송', WEEKLY_HOUR = '주간 보고 시각(시)', WEEKLY_PV = '주간 보고 미리보기 시각(시)';
const INTERNAL_MAIL = /@sungsil\.com\s*$/i; // 사내 다운로드는 보고에서 제외
function esc_(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }
function asDate_(v) { // Date 또는 'yyyy-MM-dd HH:mm' / 'MM-dd(요일)'(올해) 글자 → Date
  if (isDate_(v)) return v; const t = String(v || ''), m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  const s = t.match(/^\s*(\d{1,2})-(\d{1,2})\b/); return s ? new Date(new Date().getFullYear(), +s[1] - 1, +s[2]) : null; }
function rows_(name) { const sh = ss_().getSheetByName(name); if (!sh || sh.getLastRow() < 2) return { c: {}, v: [] }; const c = cols_(sh); return { c: c, v: sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues() }; }
// 지난주(월~일)·이번 달 범위
function weekRange_(now) { const mon = new Date(now); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7) - 7); const end = new Date(mon); end.setDate(mon.getDate() + 7); return { mon: mon, end: end }; }
function weeklyData_(now) {
  const tz = Session.getScriptTimeZone(), w = weekRange_(now), today = new Date(now); today.setHours(0, 0, 0, 0);
  // 주차·이번 달 기준 = 그 주 목요일이 속한 달 (예: 11/30~12/6 → 12월 1주차, 누계도 12월)
  const ref = new Date(w.mon.getTime() + 3 * 864e5), m0 = new Date(ref.getFullYear(), ref.getMonth(), 1), m1 = new Date(ref.getFullYear(), ref.getMonth() + 1, 1);
  const inW = (d) => d && d >= w.mon && d < w.end, inM = (d) => d && d >= m0 && d < m1, md = (d) => Utilities.formatDate(d, tz, 'M/d');
  const q = rows_(SHEET), c = q.c, g = (r, k) => (c[k] ? r[c[k] - 1] : '');
  const inq = q.v.filter((r) => String(g(r, FIELDS.company)).trim() && !NA_STAGE.test(String(g(r, H.stage))));
  const open = inq.filter((r) => String(g(r, FIELDS.status)).trim() !== '완료').map((r) => {
    const due = asDate_(g(r, H.due)), rep = asDate_(g(r, H.replied));
    return { company: g(r, FIELDS.company), product: g(r, '제품 분류') || catName_(g(r, FIELDS.product)), owner: String(g(r, H.owner)).trim(), team: g(r, H.team), stage: String(g(r, H.stage)).trim() || String(g(r, FIELDS.status)).trim(), due: due, replied: rep, time: asDate_(g(r, FIELDS.time)), memo: String(g(r, H.memo) || '') };
  }).sort((a, b) => (a.due ? a.due.getTime() : 9e15) - (b.due ? b.due.getTime() : 9e15));
  const newW = inq.filter((r) => inW(asDate_(g(r, FIELDS.time)))).map((r) => ({ time: asDate_(g(r, FIELDS.time)), company: g(r, FIELDS.company), product: g(r, FIELDS.items) || catName_(g(r, FIELDS.product)) || g(r, '제품 분류'), team: g(r, H.team), status: g(r, FIELDS.status) }));
  const newM = inq.filter((r) => inM(asDate_(g(r, FIELDS.time)))).length;
  const repM = inq.filter((r) => inM(asDate_(g(r, FIELDS.time))) && asDate_(g(r, H.replied))), onTime = repM.filter((r) => { const d = asDate_(g(r, H.due)), p = asDate_(g(r, H.replied)); return !d || p <= new Date(d.getTime() + 864e5 - 1); }).length;
  // 다운로드: 사내 메일·정보 오류 제외, 같은 회사+이메일은 묶어서 n회
  const d = rows_(DL_SHEET), dc = d.c, dg = (r, k) => (dc[k] ? r[dc[k] - 1] : '');
  const dl = d.v.filter((r) => asDate_(dg(r, '일시')) && !INTERNAL_MAIL.test(String(dg(r, '이메일'))) && !/^정보 오류/.test(String(dg(r, '후속 상태'))));
  const group = (list) => { const m = {}, out = []; list.forEach((r) => { const k = (String(dg(r, '회사명')) + '|' + String(dg(r, '이메일'))).toLowerCase(); if (m[k]) { m[k].n++; return; } m[k] = { time: asDate_(dg(r, '일시')), company: dg(r, '회사명'), product: dg(r, '관심 제품'), team: dg(r, '담당 팀'), follow: dg(r, '후속 상태'), n: 1 }; out.push(m[k]); }); return out.sort((a, b) => b.time - a.time); };
  const dlW = group(dl.filter((r) => inW(asDate_(dg(r, '일시'))))), dlM = group(dl.filter((r) => inM(asDate_(dg(r, '일시')))));
  const dlTodo = group(dl.filter((r) => String(dg(r, '후속 상태')).trim() === '미연락'));
  const internalW = d.v.filter((r) => inW(asDate_(dg(r, '일시'))) && INTERNAL_MAIL.test(String(dg(r, '이메일')))).length;
  // 홈페이지 지표 (_지표원본: 월 요약 + 일별 + 채널·페이지 표)
  const k = { visW: 0, clkW: 0, visM: '', clkM: '', kwG: '', kwN: '', kwT: '', ch: [], pages: [] };
  try {
    const sh = ss_().getSheetByName('_지표원본'); if (sh) {
      const v = sh.getDataRange().getValues(), h = v[0].map((x) => String(x).trim()), ix = (name, from) => h.indexOf(name, from || 0);
      const ym = Utilities.formatDate(ref, tz, 'yyyy-MM'), mr = v.find((r) => String(r[0]).trim() === ym || (isDate_(r[0]) && Utilities.formatDate(r[0], tz, 'yyyy-MM') === ym));
      if (mr) { k.visM = mr[ix('사용자')]; k.clkM = mr[ix('구글 클릭수')]; k.kwG = mr[ix('구글 1페이지 키워드')]; k.kwN = mr[ix('네이버 1페이지 키워드')]; k.kwT = mr[ix('측정 키워드 수')]; }
      const dU = ix('날짜'), dC = ix('날짜', dU + 1);
      v.slice(1).forEach((r) => { if (dU >= 0 && inW(asDate_(isDate_(r[dU]) ? Utilities.formatDate(r[dU], tz, 'yyyy-MM-dd') : r[dU]))) k.visW += Number(r[dU + 1]) || 0;
        if (dC >= 0 && inW(asDate_(isDate_(r[dC]) ? Utilities.formatDate(r[dC], tz, 'yyyy-MM-dd') : r[dC]))) k.clkW += Number(r[dC + 2]) || 0; });
      const ch = ix('채널'), pg = ix('페이지'), bucket = { '직접 방문': 0, '네이버 검색': 0, '구글 검색': 0, '다른 사이트·기타': 0 };
      if (ch >= 0) v.slice(1).forEach((r) => { const n = Number(r[ch + 2]) || 0, src = String(r[ch + 1]).toLowerCase(), cn = String(r[ch]); if (!cn) return;
        if (cn === 'Direct') bucket['직접 방문'] += n; else if (/naver/.test(src)) bucket['네이버 검색'] += n; else if (/google/.test(src) && /Search/.test(cn)) bucket['구글 검색'] += n; else bucket['다른 사이트·기타'] += n; });
      const tot = Object.keys(bucket).reduce((a, b) => a + bucket[b], 0) || 1; k.ch = Object.keys(bucket).map((x) => ({ name: x, pct: Math.round(bucket[x] * 100 / tot) }));
      const PN = { '/': '홈', '/index.html': '홈', '/products.html': '제품소개', '/about.html': '회사소개', '/contact.html': '견적문의', '/applications.html': '적용 분야', '/support.html': '자료실' }, pm = {};
      if (pg >= 0) v.slice(1).forEach((r) => { const u = String(r[pg]).trim(); if (!u) return; const nm = PN[u] || u; pm[nm] = (pm[nm] || 0) + (Number(r[pg + 1]) || 0); });
      k.pages = Object.keys(pm).map((x) => ({ name: x, n: pm[x] })).sort((a, b) => b.n - a.n).slice(0, 4);
    }
  } catch (err) {}
  // 개선 이력 (지난주 것, 없으면 최근 3건)
  const im = rows_('개선 이력'), imc = Object.keys(im.c), dateCol = im.c['날짜'] || im.c['일자'] || 1, txtCol = im.c['내용'] || im.c['개선 내용'] || (imc.length > 2 ? 3 : 2);
  const imp = im.v.map((r) => ({ d: asDate_(isDate_(r[dateCol - 1]) ? Utilities.formatDate(r[dateCol - 1], tz, 'yyyy-MM-dd') : r[dateCol - 1]), t: String(r[txtCol - 1] || '').trim() })).filter((x) => x.d && x.t).sort((a, b) => b.d - a.d);
  const impW = imp.filter((x) => inW(x.d));
  return { tz: tz, w: w, today: today, ref: ref, md: md, open: open, newW: newW, newM: newM, onTime: repM.length ? Math.round(onTime * 100 / repM.length) + '%' : '-',
    dlW: dlW, dlM: dlM, dlTodo: dlTodo, internalW: internalW, k: k, imp: impW.length ? impW : imp.slice(0, 3), impIsWeek: impW.length > 0 };
}
function weeklyActions_(D) {
  const a = [];
  D.open.forEach((x) => { if (!(x.due && x.due < D.today && !x.replied)) return;
    if (!x.owner || x.stage === '신규') a.push(['진행 시 업데이트 요함', x.company + ' (' + x.product + ') — 회신 기한 ' + D.md(x.due)]); // 아직 착수 전(검토·배정 단계)
    else a.push(['진행 업데이트 필요', x.company + ' (' + x.product + ') — 회신 기한 ' + D.md(x.due) + ', ' + x.owner + ', ' + x.stage + (x.memo ? ', "' + x.memo.slice(0, 30) + '"' : '')]); });
  const un = D.open.filter((x) => !x.owner); if (un.length) a.push(['담당자 배정 예정 ' + un.length + '건', un.map((x) => x.company + ' (' + x.product + (x.due ? ', 회신 ' + D.md(x.due) : '') + ')').join(' · ')]);
  // 다운로드 후속 연락(미연락)은 조치 필요에서 제외 (12-07 요청) — 4번 '지난주 자료 다운로드' 표의 후속 칸으로 확인
  return a;
}
// PDF 쪽 수 (PDF 안의 /Type /Page 개수). 읽지 못하면 0
function pdfPages_(blob) { try { const m = blob.getDataAsString('ISO-8859-1').match(/\/Type\s*\/Page(?![A-Za-z])/g); return m ? m.length : 0; } catch (err) { return 0; } }
// HTML → PDF. 구글 문서로 변환 후 PDF로 내보내야 표 칸 배경색이 보임 (기본 변환은 배경색 미지원).
// 드라이브·문서 권한 필요 (처음 1회 승인). 임시 문서는 바로 휴지통으로. 실패하면 기본 변환으로 대체
function htmlToPdf_(html, name) {
  let id = '';
  try {
    const bd = 'smgWeekly' + Date.now(), meta = { name: '_주간보고_임시', mimeType: 'application/vnd.google-apps.document' };
    const body = '--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n' + html + '\r\n--' + bd + '--';
    const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'post', contentType: 'multipart/related; boundary=' + bd,
      payload: Utilities.newBlob(body).getBytes(), headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('문서 변환 응답 ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 600));
    id = JSON.parse(res.getContentText()).id;
    try { const doc = DocumentApp.openById(id), b = doc.getBody(); b.setPageWidth(595.3).setPageHeight(841.9).setMarginTop(22).setMarginBottom(22).setMarginLeft(24).setMarginRight(24); doc.saveAndClose(); } catch (err) {}
    const pdf = DriveApp.getFileById(id).getAs('application/pdf').setName(name);
    return pdf;
  } catch (err) {
    try { mail_(notifyAdmin_(), '[주간 보고] 문서 경유 PDF 실패 → 기본 변환 사용', String(err) + '\nApps Script에서 주간보고발송을 한 번 실행해 드라이브·문서 권한을 승인해 주세요.'); } catch (e) {}
    return Utilities.newBlob(html, 'text/html', 'report.html').getAs('application/pdf').setName(name);
  } finally {
    if (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (err) {} }
  }
}
// lv 0~3: 1단계에서 홈페이지·시스템 개선 항목을 통째로 생략(개선 이력 탭에서 확인), 2단계부터 나머지 표 줄 수를 줄임 (A4 한 장에 맞추기 위해 weeklyReportMail_이 쪽 수를 확인하고 한 장이 될 때까지 올림)
function weeklyHtml_(D, test, lv) {
  const C = [{ nw: 6, dl: 5, op: 5, im: 3, ac: 6 }, { nw: 6, dl: 5, op: 5, im: 0, ac: 6 }, { nw: 4, dl: 3, op: 3, im: 0, ac: 4 }, { nw: 3, dl: 2, op: 2, im: 0, ac: 3 }][Math.min(Math.max(lv || 0, 0), 3)];
  const tz = D.tz, w = D.w, sun = new Date(w.end.getTime() - 864e5), mo = Utilities.formatDate(D.ref, tz, 'M'), wk = Math.ceil(D.ref.getDate() / 7) || 1;
  const cap = (list, n) => list.slice(0, n), more = (list, n, cols) => list.length > n ? '<tr><td colspan="' + cols + '" style="font-size:10.5px;color:#64748b;padding:3px 7px">외 ' + (list.length - n) + '건 — 문의 접수 시트에서 확인</td></tr>' : '';
  const isNewW = (x) => x.time && x.time >= D.w.mon && x.time < D.w.end, older = D.open.filter((x) => !isNewW(x));
  const E = esc_, md = D.md, act = weeklyActions_(D), th = 'font-size:11px;color:#1e3a8a;text-align:left;padding:3px 7px;border-bottom:1.5px solid #1e3a8a', td = 'font-size:11px;padding:2px 7px;border-bottom:1px solid #e2e8f0;vertical-align:top', hl = 'background:#fffbeb;font-weight:bold;';
  // 지난주 건: 노란 배경(구글 문서 경유 PDF에서 표시) + 첫 칸 주황 ● + 굵은 글씨 (배경이 안 나오는 대체 변환에서도 구분되도록)
  const MK = '<span style="color:#ea580c">● </span>', HLC = '#fde68a';
  const cell = (x, on, extra, first) => '<td' + (on ? ' bgcolor="' + HLC + '"' : '') + ' style="' + td + (on ? ';font-weight:bold;background-color:' + HLC : '') + (extra || '') + '">' + (on && first ? MK : '') + x + '</td>';
  const tag = (t, bg, fg) => '<span style="font-size:10px;font-weight:bold;color:' + fg + '">' + E(t) + '</span>';
  // 제목: 문서 변환(구글 문서 경유 PDF)이 div 위·아래 여백을 무시하는 경우가 있어, 표 칸 높이로 간격을 고정함 (위 10 · 아래 4)
  const sp = (n) => '<tr><td height="' + n + '" style="height:' + n + 'px;font-size:1px;line-height:1px;padding:0;border:0">&nbsp;</td></tr>';
  const h2 = (t) => '<table style="border-collapse:collapse;width:100%">' + sp(10) + '<tr><td style="font-size:13px;font-weight:bold;color:#1e3a8a;padding:0 0 2px 0;border-bottom:2px solid #1e3a8a">' + t + '</td></tr>' + sp(4) + '</table>';
  const tbl = (heads, rows) => '<table style="border-collapse:collapse;width:100%"><tr>' + heads.map((x) => '<th style="' + th + '">' + x + '</th>').join('') + '</tr>' + rows.join('') + '</table>';
  const none = (n) => '<tr><td colspan="' + n + '" style="' + td + ';color:#94a3b8">없음</td></tr>';
  const kpi = (lb, v, u, m) => '<td style="width:25%;padding:4px 12px;border:1px solid #cbd5e1;border-top:3px solid #1e3a8a;vertical-align:top"><div style="font-size:11px;color:#64748b;font-weight:bold">' + lb + '</div><div style="font-size:18px;font-weight:bold;margin-top:0;color:#1e3a8a">' + E(v) + '<span style="font-size:13px">' + u + '</span></div><div style="font-size:10.5px;color:#64748b">' + m + '</div></td>';
  let h = '<html><head><meta charset="utf-8"></head><body style="margin:0;font-family:\'Malgun Gothic\',\'Noto Sans KR\',sans-serif;color:#0f172a">';
  if (test) h += '<div style="color:#92400e;font-size:10.5px;padding:2px 24px">[테스트 발송 — 관리자에게만 보냄]</div>';
  h += '<div style="padding:8px 24px 6px;border-bottom:3px solid #1e3a8a"><div style="font-size:20px;font-weight:bold;color:#1e3a8a">SMG 홈페이지 주간 보고</div><div style="font-size:11px;color:#475569;margin-top:3px">' + mo + '월 ' + wk + '주차 · ' + md(w.mon) + '(월) ~ ' + md(sun) + '(일) &nbsp;|&nbsp; ' + Utilities.formatDate(new Date(), tz, 'M/d HH:mm') + ' 자동 생성 &nbsp;|&nbsp; <span style="color:#ea580c">●</span>·노란색 = 지난주 발생 건 &nbsp;|&nbsp; 영업 정보 포함 — 외부 공유 금지</div></div><div style="padding:0 24px">';
  h += h2('1. 한눈에 보기') + '<table style="border-collapse:collapse;width:100%"><tr>' + kpi('신규 견적·기술 문의', D.newW.length, '건', mo + '월 누계 ' + D.newM + '건') + kpi('자료 다운로드', D.dlW.reduce((a, x) => a + x.n, 0), '건', mo + '월 누계 ' + D.dlM.reduce((a, x) => a + x.n, 0) + '건') +
    kpi('방문자', D.k.visW, '명', mo + '월 누계 ' + E(D.k.visM) + '명') + kpi('구글 검색 클릭', D.k.clkW, '회', mo + '월 누계 ' + E(D.k.clkM) + '회') + '</tr></table>' +
    '<div style="font-size:10.5px;color:#64748b;margin-top:4px">진행 중 문의 ' + D.open.length + '건 · 기한 내 회신율 ' + D.onTime + ' (' + mo + '월)</div>';
  h += h2('2. 진행 확인') + '<table style="border-collapse:collapse;width:100%"><tr><td style="border:2px solid #f59e0b;padding:6px 14px">' + (act.length ? '<div style="font-size:12.5px;font-weight:bold;color:#92400e;margin-bottom:4px">이번 주 확인할 건 (' + md(D.today) + ' 기준)</div><ul style="margin:0;padding-left:18px">' + cap(act, C.ac).map((x) => '<li style="font-size:11px;line-height:1.5"><b>' + E(x[0]) + '</b> ' + E(x[1]) + '</li>').join('') + (act.length > C.ac ? '<li style="font-size:10.5px;color:#64748b;list-style:none">외 ' + (act.length - C.ac) + '건 — 보고 탭에서 확인</li>' : '') + '</ul>' : '<div style="font-size:12px;color:#067647">모든 문의가 순조롭게 진행 중</div>') + '</td></tr></table>';
  h += h2('3. 지난주 신규 문의') + tbl(['접수일', '회사', '제품', '담당 팀', '상태'], D.newW.length ? cap(D.newW, C.nw).map((x) => '<tr>' + cell(md(x.time), 1, '', 1) + cell(E(x.company), 1) + cell(E(String(x.product).slice(0, 40)), 1) + cell(E(x.team), 1) + cell(tag(x.status || '신규', '', '#1d4ed8'), 1) + '</tr>').concat([more(D.newW, C.nw, 5)]) : [none(5)]);
  h += h2('4. 지난주 자료 다운로드') + tbl(['일시', '회사', '관심 제품', '담당 팀'], D.dlW.length ? cap(D.dlW, C.dl).map((x) => '<tr>' + cell(md(x.time), 1, '', 1) + cell(E(x.company) + (x.n > 1 ? ' <span style="color:#64748b;font-weight:normal">(' + x.n + '회)</span>' : ''), 1) + cell(E(String(x.product).split(',').length >= 5 ? '전 제품' : x.product), 1) + cell(E(String(x.team).split(',').length >= 4 ? '관리자 확인' : x.team), 1) + '</tr>').concat([more(D.dlW, C.dl, 4)]) : [none(4)]) +
    (D.internalW ? '<div style="font-size:10.5px;color:#64748b;margin-top:3px">사내(@sungsil.com) 다운로드 ' + D.internalW + '건은 제외</div>' : '');
  h += h2('5. 이전 접수 · 진행 중 문의 (회신 기한 순)') + tbl(['회사', '제품', '담당', '진행', '회신 기한'], older.length ? cap(older, C.op).map((x) => { const over = x.due && x.due < D.today && !x.replied, isNew = x.time && x.time >= w.mon && x.time < w.end;
    return '<tr>' + cell(E(x.company), isNew, '', 1) + cell(E(x.product), isNew) + cell(E(x.owner || '배정 예정'), isNew, x.owner ? '' : ';color:#b45309') + cell(tag(x.stage, '', x.stage === '신규' ? '#1d4ed8' : '#92400e'), isNew) + cell(x.due ? (over ? tag(md(x.due) + ' · 업데이트 필요', '', '#b45309') : md(x.due) + (x.replied ? ' (회신 완료)' : '')) : '-', isNew) + '</tr>'; }).concat([more(older, C.op, 5)]) : [none(5)]);
  h += h2('6. 홈페이지 유입 (최근 28일)') + '<div style="font-size:11px;line-height:1.7"><b style="color:#1e3a8a">유입 경로</b> &nbsp;' + D.k.ch.map((x) => E(x.name) + ' <b>' + x.pct + '%</b>').join(' · ') +
    '<br><b style="color:#1e3a8a">많이 본 페이지</b> &nbsp;' + D.k.pages.map((x) => E(x.name) + ' ' + Number(x.n).toLocaleString()).join(' · ') +
    (D.k.kwT ? '<br><b style="color:#1e3a8a">검색 첫 페이지 키워드</b> &nbsp;구글 ' + E(D.k.kwG) + '개 · 네이버 ' + E(D.k.kwN) + '개 (' + E(D.k.kwT) + '개 중)' : '') + '</div>';
  if (C.im > 0) h += h2('7. ' + (D.impIsWeek ? '지난주' : '최근') + ' 홈페이지·시스템 개선') + tbl(['날짜', '내용'], D.imp.length ? cap(D.imp, C.im).map((x) => '<tr>' + cell(md(x.d), D.impIsWeek, ';width:60px', 1) + cell(E(x.t), D.impIsWeek) + '</tr>').concat([more(D.imp, C.im, 2)]) : [none(2)]);
  h += '</div></body></html>';
  return { html: h, label: mo + '월 ' + wk + '주차 (' + md(w.mon) + '~' + md(sun) + ')', actions: act.length };
}
// 설정 탭 "주간 보고 발송": 테스트(기본) = 관리자 메일에게만 / 발송 = 받는 사람 전원 / 안 함 = 중지
// pv = true: 미리보기 (모드와 관계없이 관리자에게만, 제목 [미리보기]). 월요일 미리보기 시각(기본 6시)에 자동 1번, 이후 보고 시각(기본 8시)에 전원 발송
function weeklyReportMail_(pv) {
  const cfg = cfg_(), mode = String(cfg[WEEKLY_MODE] || '테스트').trim();
  if (/^(안 ?함|아니오|no|off|중지)$/i.test(mode)) return;
  const test = mode !== '발송' || !!pv;
  const to = test ? notifyAdmin_() : String(cfg[WEEKLY_CFG] || '').split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(',');
  if (!to) return;
  const now = new Date(), D = weeklyData_(now), tz = D.tz, pdfName = 'SMG_홈페이지_주간보고_' + Utilities.formatDate(D.w.mon, tz, 'yyMMdd') + '.pdf';
  let R, pdf, pages = 0;
  try { for (let lv = 0; lv < 4; lv++) { R = weeklyHtml_(D, test, lv); pdf = htmlToPdf_(R.html, pdfName); pages = pdfPages_(pdf); if (pages <= 1) break; } } // A4 한 장이 될 때까지 표 줄 수를 줄여 다시 만듦
  catch (err) { mail_(notifyAdmin_(), '[주간 보고] PDF 생성 실패 ' + (R ? R.label : ''), String(err)); return; }
  if (pages > 1) { try { mail_(notifyAdmin_(), '[주간 보고] PDF가 A4 한 장을 넘음 (' + pages + '쪽)', '표 줄 수를 가장 적게 줄여도 한 장을 넘었습니다. 이번 PDF는 그대로 발송됩니다. 내용이 많은 주이니 보고 탭과 함께 확인해 주세요.'); } catch (e) {} }
  const nNew = D.newW.length, nDl = D.dlW.reduce((a, x) => a + x.n, 0), sh = ss_().getSheetByName(WEEKLY_TAB);
  const link = ss_().getUrl() + (sh ? '#gid=' + sh.getSheetId() : ''), mlink = mobileLink_();
  const lines = ['SMG 홈페이지 ' + R.label + ' 주간 보고를 PDF로 첨부합니다.', '',
    '· 신규 문의 ' + nNew + '건 · 자료 다운로드 ' + nDl + '건 · 방문자 ' + D.k.visW + '명',
    '· 진행 확인 ' + R.actions + '건 (PDF 2번 항목 참고)', '', '실시간 현황(보고 탭): ' + link].concat(mlink ? ['📱 휴대폰에서 보기·입력: ' + mlink] : [], ['※ 고객 정보 포함 — 외부 공유 금지']);
  const pvNote = '[미리보기 — 관리자에게만 보냄. ' + cfgNum_(WEEKLY_HOUR, 8, 0, 23) + '시 이후 받는 사람 전원에게 발송됨. 보내지 않으려면 설정 탭 "주간 보고 발송"을 "중지"로 바꾸세요]';
  const htmlBody = (pv ? '<p style="color:#92400e;font-size:12px">' + pvNote + '</p>' : test ? '<p style="color:#92400e;font-size:12px">[테스트 발송 — 관리자에게만 보냄. 설정 탭 "주간 보고 발송"을 "발송"으로 바꾸면 받는 사람 전원에게 나감]</p>' : '') +
    '<div style="font-family:\'Malgun Gothic\',sans-serif;font-size:14px;line-height:1.7">SMG 홈페이지 <b>' + esc_(R.label) + '</b> 주간 보고를 PDF로 첨부합니다.<br><br>' +
    '· 신규 문의 <b>' + nNew + '</b>건 · 자료 다운로드 <b>' + nDl + '</b>건 · 방문자 <b>' + D.k.visW + '</b>명<br>' +
    '· 진행 확인 <b style="color:#b45309">' + R.actions + '</b>건 (PDF 2번 항목 참고)<br><br>' +
    '<a href="' + link + '">실시간 현황 보기 (보고 탭)</a><br>' + (mlink ? '<a href="' + mlink + '">📱 휴대폰에서 보기·입력</a><br>' : '') + '<span style="color:#64748b;font-size:12px">※ 고객 정보 포함 — 외부 공유 금지</span></div>';
  let name = 'SMG 홈페이지 문의'; try { name = String(cfg[CFG.sender] || '').trim() || name; } catch (err) {}
  MailApp.sendEmail({ to: to, subject: (pv ? '[미리보기] ' : test ? '[테스트] ' : '') + '[SMG 홈페이지 주간 보고] ' + R.label + ' · 신규 문의 ' + nNew + ' · 다운로드 ' + nDl + ' · 진행 확인 ' + R.actions,
    body: (pv ? pvNote + '\n\n' : test ? '[테스트 발송 — 관리자에게만 보냄]\n\n' : '') + lines.join('\n'), htmlBody: htmlBody, name: name, attachments: [pdf] });
}
/** 필요할 때 실행: 주간 보고 PDF 메일을 지금 바로 발송 (처음 실행 시 드라이브 권한 승인) */
function 주간보고발송() { weeklyReportMail_(); }
/** 필요할 때 실행: 주간 보고 미리보기를 지금 바로 관리자에게만 발송 (받는 사람 전원에게는 가지 않음) */
function 주간보고미리보기() { weeklyReportMail_(true); }
// 설정 탭 "아침 알림 메일"·"업데이트 확인 요청 메일"에 아니오/중지를 적으면 해당 메일만 멈춤 (비어 있으면 발송)
function mailOff_(key) { return /^(아니오|아니요|no|off|중지|일시 ?중지|미사용|x)/i.test(String(cfg_()[key] || '').trim()); }
const CFG_MORNING = '아침 알림 메일', CFG_NUDGE = '업데이트 확인 요청 메일';
function dailyReminder() {
  const day = new Date().getDay(); if (day === 0 || day === 6) return; // 주말 제외
  if (day === 1) { try { downloadFollowupMail_(); } catch (err) {} }
  if (!mailOff_(CFG_NUDGE)) { try { nudgeMail_(); } catch (err) {} }
  if (mailOff_(CFG_MORNING)) return;
  const items = remindItems_(); if (!items.length) return;
  const mails = teamMails_(), teams = {};
  items.forEach((x) => teamsOf_(x.team).forEach((t) => { (teams[t] = teams[t] || []).push(x); })); // 공동 담당(예: 영업1팀, 부설연구소)은 각 팀에 모두
  Object.keys(teams).forEach((t) => { if (mails[t]) mail_(mails[t], '[회신 기한 알림] ' + t + ' ' + teams[t].length + '건', remindBody_(teams[t])); });
  mail_(notifyAdmin_(), '[회신 기한 알림] 전체 ' + items.length + '건', remindBody_(items));
}
// ── 기한 초과 즉시 알림: 회신 기한이 지난 미회신 건 → 관리자에게 건별 1회 ──
function overdueKey_(x) { return (x.at instanceof Date ? x.at.getTime() : String(x.at)) + '|' + x.company; }
function overdueWatch() {
  const h = new Date().getHours(); if (h < cfgNum_(CFG.from, WATCH_FROM, 0, 23) || h > cfgNum_(CFG.to, WATCH_TO, 0, 23)) return;
  const to = notifyAdmin_(), teamOn = !/^(아니오|아니요|no|off|미사용|x)$/i.test(String(cfg_()[CFG.overTeam] || '').trim());
  const p = PropertiesService.getScriptProperties();
  let sent = []; try { sent = JSON.parse(p.getProperty('OVERDUE_SENT') || '[]'); } catch (err) {}
  const items = remindItems_().filter((x) => x.kind === '⛔ 기한 초과');
  const fresh = items.filter((x) => sent.indexOf(overdueKey_(x)) < 0);
  if (fresh.length) {
    const nm = (l) => l.slice(0, 3).map((x) => x.company).join(', ') + (l.length > 3 ? ' 외 ' + (l.length - 3) + '건' : '');
    const head = '회신 기한이 지났는데 "회신일"이 비어 있는 건입니다. 고객 회신 후 "진행 단계"를 선택하거나 "회신일"을 입력해 주세요.\n\n';
    let ok = false, tried = false;
    if (teamOn) { // 담당 팀(공동 담당 포함)에도 팀별로
      const mails = teamMails_(), teams = {};
      fresh.forEach((x) => teamsOf_(x.team).forEach((t) => { (teams[t] = teams[t] || []).push(x); }));
      Object.keys(teams).forEach((t) => { if (!mails[t]) return; tried = true; if (mail_(mails[t], '[⛔ 회신 기한 초과] ' + t + ' · ' + nm(teams[t]), head + remindBody_(teams[t]))) ok = true; });
    }
    if (to) { tried = true; if (mail_(to, '[⛔ 회신 기한 초과] ' + nm(fresh), head + remindBody_(fresh))) ok = true; }
    if (!tried) return; // 받을 사람이 없으면 기록하지 않음 (설정 후 다시 알림)
    if (!ok) return; // 발송 실패 → 다음 확인 때 다시 시도
  }
  p.setProperty('OVERDUE_SENT', JSON.stringify(items.map(overdueKey_))); // 지금 초과 중인 건만 보관 (회신되면 자동 정리)
}
// ── 1시간마다 실행: 기한 초과 확인 + 설정 탭 "아침 알림 시각"이 되면 하루 1번 아침 알림 ──
// 정기 점검: 진행 단계·사내 담당이 있는데 상태가 "신규"로 남은 행 → "처리중" (여러 칸 붙여넣기·배포 전 입력 등 자동 처리가 빠진 경우 보정)
function syncStatus_() {
  const sh = sheet_(), c = cols_(sh), n = nextRow_(sh, c) - 2; if (n < 1 || !c[FIELDS.status] || !c[H.owner] || !c[H.stage]) return 0;
  let k = 0;
  sh.getRange(2, 1, n, sh.getLastColumn()).getValues().forEach((v, i) => {
    if (v[c[FIELDS.status] - 1] === '신규' && String(v[c[H.owner] - 1]).trim() && String(v[c[H.stage] - 1]).trim() && v[c[FIELDS.source] - 1] !== 'download') {
      const r = i + 2; sh.getRange(r, c[FIELDS.status]).setValue('처리중'); k++;
      log_(SHEET, sh.getRange(r, c[FIELDS.status]).getA1Notation(), v[c[FIELDS.company] - 1], FIELDS.status, '신규', '처리중', '', '자동 (정기 점검: 진행 단계 입력됨)');
    }
  });
  return k;
}
// ── 시트 접근 권한 현황·이력: 1시간마다 공유 목록을 읽어 "권한 관리" 탭 갱신, 바뀐 내용은 변경 로그에 기록 ──
//  (부여·해제한 사람은 구글이 알려주지 않으므로 "메모" 칸에 직접 적음. 확인일 = 시스템이 감지한 시각, 최대 1시간 차이)
function syncAccess_() {
  const ss = ss_(), own = String((ss.getOwner() && ss.getOwner().getEmail()) || '').toLowerCase(), cur = {};
  ss.getEditors().forEach((u) => { const e = String(u.getEmail() || '').toLowerCase(); if (e) cur[e] = e === own ? '소유자' : '편집자'; });
  // getViewers()는 구글 채팅방·그룹 공유가 있으면 서버 오류가 날 수 있음 → 실패 시 뷰어는 건드리지 않고 편집자만 갱신
  let viewersOk = true;
  try { ss.getViewers().forEach((u) => { const e = String(u.getEmail() || '').toLowerCase(); if (e && !cur[e]) cur[e] = '뷰어'; }); } catch (err) { viewersOk = false; }
  const sh = aclSheet_(), c = cols_(sh), now = new Date(), seen = {};
  let n = sh.getLastRow(); let k = 0;
  const vals = n > 1 ? sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues() : [];
  const lg = (r, email, item, before, after) => { k++; log_(ACL_SHEET, sh.getRange(r, c['구글 계정']).getA1Notation(), email, item, before, after, '', '자동 (권한 점검)'); };
  vals.forEach((v, i) => {
    const r = i + 2, e = String(v[c['구글 계정'] - 1] || '').trim().toLowerCase(); if (!e) return; seen[e] = 1;
    const st = v[c['상태'] - 1], role = v[c['권한'] - 1];
    if (!cur[e] && !viewersOk) return; // 뷰어 목록을 못 읽은 경우: 편집자→뷰어 변경일 수 있으므로 해제 판정 안 함
    if (cur[e]) {
      if (st !== '사용 중') { writeRow_(sh, c, r, { '상태': '사용 중', '권한': cur[e], '부여 확인일': now, '해제 확인일': '' }); lg(r, e, '권한 부여', st || '', cur[e]); }
      else if (role !== cur[e]) { writeRow_(sh, c, r, { '권한': cur[e] }); lg(r, e, '권한 변경', role, cur[e]); }
    } else if (st === '사용 중') { writeRow_(sh, c, r, { '상태': '해제', '해제 확인일': now }); lg(r, e, '권한 해제', role, '해제'); }
  });
  Object.keys(cur).filter((e) => !seen[e]).forEach((e) => { n = nextRowBy_(sh, c, '구글 계정'); writeRow_(sh, c, n, { '구글 계정': e, '권한': cur[e], '상태': '사용 중', '부여 확인일': now }); lg(n, e, '권한 부여', '', cur[e]); });
  return k;
}
/** 필요할 때 실행: 권한 현황 즉시 갱신 */
function 권한점검() { return syncAccess_(); }
// ── 마케팅 지표 시트로 월별 실제 영업 수치 보내기: 문의(해당 없음 제외)·자료 다운로드(개인정보 동의·연락처 남김) ──
//  설정 탭 운영 설정 "마케팅 지표 시트 주소"(시트 주소 또는 ID)가 있을 때만. 대상 시트 "영업_월별" 탭을 통째로 새로 씀
function pushMarketing_() {
  const raw = String(cfg_()[CFG.mkt] || '').trim(); if (!raw) return;
  const id = (raw.match(/\/d\/([\w-]{20,})/) || [])[1] || raw;
  const m = {}, mon = (d) => (d instanceof Date ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM') : String(d).slice(0, 7));
  const get = (k) => (m[k] = m[k] || [k, 0, 0]);
  const sh = sheet_(), c = cols_(sh), n = nextRow_(sh, c) - 2;
  if (n > 0) sh.getRange(2, 1, n, sh.getLastColumn()).getValues().forEach((v) => {
    const t = v[c[FIELDS.time] - 1]; if (!t || v[c[FIELDS.source] - 1] === 'download' || NA_STAGE.test(String(c[H.stage] ? v[c[H.stage] - 1] : ''))) return;
    get(mon(t))[1]++;
  });
  const dl = dlSheet_(), dc = cols_(dl), dn = nextRowBy_(dl, dc, '일시') - 2;
  if (dn > 0) dl.getRange(2, 1, dn, dl.getLastColumn()).getValues().forEach((v) => {
    const t = v[dc['일시'] - 1]; if (!t || v[dc['구분'] - 1] !== '연락처 남김') return; get(mon(t))[2]++;
  });
  const out = SpreadsheetApp.openById(id); let ts = out.getSheetByName('영업_월별'); if (!ts) ts = out.insertSheet('영업_월별');
  const rows = [['월', '문의 접수(실제)', '자료 다운로드(동의)']].concat(Object.keys(m).sort().map((k) => m[k]));
  ts.clearContents(); ts.getRange(1, 1, rows.length, 3).setValues(rows); ts.getRange(1, 1, 1, 3).setFontWeight('bold');
  ts.getRange(1, 5).setValue('문의 접수 시트에서 1시간마다 자동 기록 (수정 금지). 마지막: ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'));
}
function hourlyJob() {
  try { pushMarketing_(); } catch (err) {}
  try { syncAccess_(); } catch (err) {}
  try { syncStatus_(); } catch (err) {}
  try { overdueWatch(); } catch (err) {}
  try { reassignWatch_(); } catch (err) {}
  try { sortClients_(); } catch (err) {}
  try { sortInquiries_(); } catch (err) {}
  try { buildHistoryView_(); } catch (err) {} // 이력 보기 탭 (문의별 묶음)
  try { // 주간 보고 미리보기: 월요일 미리보기 시각(기본 6시) 이후 보고 시각 전 첫 정시에 관리자에게만 1번
    const pn = new Date(), pd = Utilities.formatDate(pn, Session.getScriptTimeZone(), 'yyyy-MM-dd'), pp = PropertiesService.getScriptProperties();
    if (pn.getDay() === 1 && pn.getHours() >= cfgNum_(WEEKLY_PV, 6, 0, 23) && pn.getHours() < cfgNum_(WEEKLY_HOUR, 8, 0, 23) && pp.getProperty('LAST_WEEKLY_PV') !== pd && pp.getProperty('LAST_WEEKLY') !== pd) { pp.setProperty('LAST_WEEKLY_PV', pd); weeklyReportMail_(true); }
  } catch (err) {}
  try { // 주간 보고: 월요일 설정 시각(기본 8시) 이후 첫 정시에 1번
    const wn = new Date(), wd = Utilities.formatDate(wn, Session.getScriptTimeZone(), 'yyyy-MM-dd'), wp = PropertiesService.getScriptProperties();
    if (wn.getDay() === 1 && wn.getHours() >= cfgNum_(WEEKLY_HOUR, 8, 0, 23) && wp.getProperty('LAST_WEEKLY') !== wd) { wp.setProperty('LAST_WEEKLY', wd); weeklyReportMail_(); }
  } catch (err) {}
  const now = new Date(), p = PropertiesService.getScriptProperties(), today = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const h = now.getHours(), rh = cfgNum_(CFG.remind, REMIND_HOUR, 0, 23);
  if (h >= rh && h <= rh + 2 && p.getProperty('LAST_DAILY') !== today) { p.setProperty('LAST_DAILY', today); dailyReminder(); }
}
/** 처음 한 번 실행(코드 교체 후 다시 1번): 1시간마다 hourlyJob 예약. 알림 시각은 설정 탭에서 바꿈 (다시 실행해도 중복 생성 안 됨) */
function installTriggers() {
  ScriptApp.getProjectTriggers().filter((t) => ['dailyReminder', 'overdueWatch', 'hourlyJob'].indexOf(t.getHandlerFunction()) >= 0).forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('hourlyJob').timeBased().everyHours(1).create();
}

// ── 문의 상세 창: 시트 메뉴 "📋 문의 관리 → 문의 상세 열기" (문의·현황 탭에서 행을 선택하고 열면 그 건이 바로 열림) ──
// 입력·저장 → 진행 이력 탭에 한 줄 기록 + 문의 탭 해당 행 최신 값 갱신. 문의 탭에서 직접 고쳐도 진행 이력에 기록
const HIST_SHEET = '진행 이력', HIST_LABELS = ['일시', '문의 키', '회사명', '사내 담당', '진행 단계', '다음 조치일', '회신일', '내용', '입력자', '경로'];
const HIST_FIELDS = [H.owner, H.stage, H.next, H.memo, H.replied];
function histSheet_() { let sh = ss_().getSheetByName(HIST_SHEET); if (!sh) { sh = ss_().insertSheet(HIST_SHEET); header_(sh, HIST_LABELS, '#f59e0b'); sh.getRange('A:J').setNumberFormat('@'); } return sh; }
function inqKey_(v) { return isDate_(v) ? Utilities.formatDate(new Date(Math.round(v.getTime() / 1000) * 1000), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm') : String(v || '').trim().slice(0, 16); } // 초 단위 반올림 후 분 미만 버림 = 시트 표시(yyyy-MM-dd HH:mm)와 동일. 예전 분 반올림은 30초 이상 접수 건의 이력 매칭이 어긋났음
function dtxt_(v, f) { const d = asDate_(v); if (!d) return String(v || ''); f = f || 'yyyy-MM-dd'; return /\(E\)$/.test(f) ? Utilities.formatDate(d, Session.getScriptTimeZone(), f.replace('(E)', '')) + '(' + kday_(d) + ')' : Utilities.formatDate(d, Session.getScriptTimeZone(), f); }
function userName_(email) { // 권한 관리 탭 구글 계정 → 이름
  if (!email) return '';
  try { const sh = ss_().getSheetByName(ACL_SHEET), c = cols_(sh); const hit = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), sh.getLastColumn()).getValues().find((r) => String(r[c['구글 계정'] - 1]).toLowerCase() === email.toLowerCase()); if (hit && hit[c['이름'] - 1]) return String(hit[c['이름'] - 1]); } catch (err) {}
  return email.split('@')[0];
}
// 진행 이력 한 줄이 비어 있는지 (담당·단계·다음 조치·회신·내용 모두 없음) → 이력 보기·처리 이력 칸에서 뺌
function histEmpty_(e) { return ![3, 4, 5, 6, 7].some((i) => String(e[i] || '').trim()); }
// 문의 행 o(머리글→값)의 현재 상태를 진행 이력에 한 줄 기록
function histAdd_(o, memo, by, via, replied) {
  if (!String(o[FIELDS.company] || '').trim() || ![o[H.owner], o[H.stage], o[H.next], replied, memo].some((v) => String(v || '').trim())) return; // 빈 행·내용 없는 수정은 기록 안 함
  histSheet_().appendRow([Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'), inqKey_(o[FIELDS.time]), String(o[FIELDS.company] || ''),
    String(o[H.owner] || ''), String(o[H.stage] || ''), o[H.next] ? dtxt_(o[H.next]) : '', replied ? dtxt_(replied) : '', memo || '', by || '', via]);
}
// 문의 탭에서 진행 입력 칸을 직접 고치면 값을 되돌리고 "📋 문의 관리 → 문의 상세"를 쓰도록 팝업 안내 (휴대폰 포함, 시트 소유자 제외)
const DETAIL_FIELDS = [FIELDS.category, FIELDS.status, H.owner, H.stage, H.next, H.replied, H.memo, '대응 구분'];
const LOCK_FIELDS = [H.owner, H.stage, H.next, H.replied, H.memo]; // 문의 상세에서만 입력 (직접 입력은 되돌림)
function isOwner_(email) { try { const ow = ss_().getOwner(); return !!email && !!ow && ow.getEmail().toLowerCase() === String(email).toLowerCase(); } catch (err) { return false; } }
function detailNudge_(blocked) {
  try { if (blocked) ss_().toast('입력이 되돌려졌습니다. PC에서 📋 문의 관리 → 문의 상세 열기로 입력해 주세요.', '직접 입력 불가', 10); } catch (err) {}
  try {
    const uc = CacheService.getUserCache(); if (uc.get('detail_nudge')) return; uc.put('detail_nudge', '1', blocked ? 300 : 1800);
  } catch (err) {}
  try { SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(NUDGE_HTML).setWidth(640).setHeight(500), '문의 입력 안내'); return; } catch (err) {}
  try { SpreadsheetApp.getUi().alert('문의 입력은 상단 메뉴 「📋 문의 관리」에서 해 주세요', '상단 메뉴줄 맨 오른쪽 「📋 문의 관리」 → 「문의 상세 열기」\n\n문의 탭에 직접 입력한 값은 되돌려졌습니다. (휴대폰에서는 조회만 가능)', SpreadsheetApp.getUi().ButtonSet.OK); return; } catch (err) {}
  try { ss_().toast('문의 입력은 상단 메뉴 📋 문의 관리 → 문의 상세 열기에서 해 주세요.', '안내', 10); } catch (err) {}
}
// 안내 창: 상단 메뉴줄을 그려 「📋 문의 관리」 위치를 강조
const NUDGE_HTML = String.raw`<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font-family:'Malgun Gothic','Noto Sans KR',sans-serif;color:#0f172a;padding:14px 18px}
h1{font-size:20px;margin:0 0 6px;color:#1e3a8a}.sub{font-size:13px;color:#475569;margin-bottom:14px}
.bar{display:flex;align-items:center;gap:2px;background:#f1f3f4;border:1px solid #dadce0;border-radius:8px;padding:8px 10px;font-size:12.5px;color:#3c4043;position:relative;flex-wrap:nowrap}
.bar span{padding:4px 5px;white-space:nowrap}.bar .hit{margin-left:6px;background:#fde68a;border:2px solid #f59e0b;border-radius:6px;font-weight:bold;color:#92400e;font-size:15px;padding:6px 10px;box-shadow:0 0 0 4px rgba(245,158,11,.25);animation:p 1.2s ease-in-out infinite}
@keyframes p{50%{box-shadow:0 0 0 9px rgba(245,158,11,.15)}}
.arrow{text-align:right;font-size:13px;color:#b45309;font-weight:bold;margin:6px 4px 0}
.drop{margin:4px 0 0 auto;width:250px;border:1px solid #dadce0;border-radius:6px;box-shadow:0 2px 6px rgba(0,0,0,.15);font-size:13.5px;padding:8px 12px;background:#fff}
.drop b{background:#e8f0fe;padding:3px 6px;border-radius:4px}.go{cursor:pointer}.go:hover{filter:brightness(.95);text-decoration:underline}
.link{display:block;margin:10px 0 0;text-align:center;font-size:15px;font-weight:bold;color:#fff;background:#f59e0b;border-radius:8px;padding:10px;cursor:pointer;text-decoration:none}.link:hover{background:#d97706}
ol{font-size:13.5px;line-height:1.7;margin:14px 0 6px;padding-left:20px}.note{font-size:12px;color:#64748b}
.btns{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
button{font:inherit;font-size:13.5px;border-radius:6px;padding:8px 16px;cursor:pointer;border:1px solid #cbd5e1;background:#fff}
button.p{background:#1e3a8a;color:#fff;border-color:#1e3a8a;font-weight:bold}
</style></head><body>
<h1>문의 입력은 「📋 문의 관리」에서 해 주세요</h1>
<div class="sub">담당 지정·진행 단계·다음 조치일·진행 내용을 한 화면에서 입력하고, 진행 이력이 건별로 쌓입니다.</div>
<div class="bar"><span>파일</span><span>수정</span><span>보기</span><span>삽입</span><span>서식</span><span>데이터</span><span>도구</span><span>확장 프로그램</span><span>도움말</span><span class="hit go" onclick="go()" title="눌러서 바로 열기">📋 문의 관리</span></div>
<div class="arrow">▲ 시트 맨 위 메뉴줄 맨 오른쪽</div>
<div class="drop go" onclick="go()" title="눌러서 바로 열기"><b>문의 상세 열기 (선택한 행)</b></div>
<a class="link" href="#" onclick="go();return false">▶ 여기를 누르면 이 문의의 상세 창이 바로 열립니다</a>
<ol><li>문의 탭(또는 현황 탭)에서 해당 문의 행을 클릭</li><li>상단 <b>📋 문의 관리</b> → <b>문의 상세 열기</b></li><li>사내 담당 · 진행 단계 · 다음 조치일 · 내용 입력 후 <b>저장</b></li></ol>
<div class="note">문의 탭에 직접 입력한 값은 <b>되돌려졌습니다</b>. 진행 입력은 PC의 문의 상세 창에서만 할 수 있습니다 (휴대폰 앱은 조회만 가능).</div>
<div class="btns"><button onclick="google.script.host.close()">닫기</button><button class="p" onclick="go()">지금 문의 상세 열기</button></div>
<script>var busy=false;function go(){if(busy)return;busy=true;document.body.style.cursor="wait";google.script.run.withFailureHandler(function(){google.script.host.close()}).문의상세열기();}</script>
</body></html>`;
function onOpen() { try { SpreadsheetApp.getUi().createMenu('📋 문의 관리').addItem('문의 상세 열기 (선택한 행)', '문의상세열기').addItem('이력 보기 새로고침', '이력보기새로고침').addSeparator().addItem('📖 사용 매뉴얼 열기', '사용매뉴얼열기').addToUi(); } catch (err) {}
  try { ss_().toast('문의 확인·입력은 상단 메뉴 📋 문의 관리 → 문의 상세 열기에서 해 주세요.', 'SMG 문의 접수', 10); } catch (err) {} }
function 문의상세열기() {
  let key = '';
  try {
    const sh = SpreadsheetApp.getActiveSheet(), r = sh.getActiveRange().getRow(), nm = sh.getName();
    if (nm === SHEET && r > 1) { const c = cols_(sh); key = inqKey_(sh.getRange(r, c[FIELDS.time]).getValue()); }
    else if (nm === '현황' && r >= 11 && r <= 18) { const row = Number(sh.getRange(r, 24).getValue()); if (row > 1) { const q = sheet_(), c = cols_(q); key = inqKey_(q.getRange(row, c[FIELDS.time]).getValue()); } } // 현황 X열 = 문의 행 번호
  } catch (err) {}
  const html = HtmlService.createHtmlOutput(DETAIL_HTML.replace("'__INIT__'", JSON.stringify(key || '__INIT__'))).setWidth(1100).setHeight(720);
  SpreadsheetApp.getUi().showModalDialog(html, '문의 상세');
}
function detailRows_() { const sh = sheet_(), c = cols_(sh), n = sh.getLastRow(); return { sh: sh, c: c, v: n < 2 ? [] : sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues() }; }
function inqView_(c, r) {
  const g = (h) => (c[h] ? r[c[h] - 1] : ''), today = new Date(); today.setHours(0, 0, 0, 0);
  const due = asDate_(g(H.due)), st = String(g(FIELDS.status) || ''), stage = String(g(H.stage) || ''), na = NA_STAGE.test(stage), rep = g(H.replied);
  return { key: inqKey_(g(FIELDS.time)), company: String(g(FIELDS.company) || ''), status: st, stage: stage, owner: String(g(H.owner) || ''), team: String(g(H.team) || ''),
    category: String(g(FIELDS.category) || ''), product: String(g(FIELDS.category) || catName_(g(FIELDS.product)) || ''), due: due ? dtxt_(due, 'MM-dd') : '',
    over: !!(due && due < today && !rep && st !== '완료' && !na), open: st !== '완료' && !na };
}
function detailInit() {
  const d = detailRows_(), list = d.v.filter((r) => String(r[d.c[FIELDS.company] - 1] || '').trim() && r[d.c[FIELDS.time] - 1]).map((r) => inqView_(d.c, r));
  let owners = [], stages = [];
  try { const s = ss_().getSheetByName(SET_SHEET); owners = s.getRange('A2:A30').getValues().map((x) => String(x[0]).trim()).filter(Boolean); stages = s.getRange('T2:T15').getValues().map((x) => String(x[0]).trim()).filter(Boolean); } catch (err) {}
  let me = ''; try { me = userName_(Session.getActiveUser().getEmail() || ''); } catch (err) {} // 로그인 계정 → 이름 (목록 "내 담당"·사내 담당 기본값)
  return { list: list, owners: owners, stages: stages, me: me };
}
function detailGet(key) {
  const d = detailRows_(), r = d.v.find((x) => inqKey_(x[d.c[FIELDS.time] - 1]) === key); if (!r) throw new Error('문의를 찾을 수 없습니다. 창을 닫고 다시 열어 주세요.');
  const g = (h) => (d.c[h] ? r[d.c[h] - 1] : ''), inq = inqView_(d.c, r);
  Object.assign(inq, { name: String(g(FIELDS.name) || ''), title: String(g(FIELDS.title) || ''), phone: String(g(FIELDS.phone) || ''), email: String(g(FIELDS.email) || ''),
    qty: String(g(FIELDS.qty) || ''), type: String(g(FIELDS.type) || ''), product: String(catName_(g(FIELDS.product)) || g(FIELDS.items) || ''),
    message: String(g(FIELDS.message) || ''), time: dtxt_(g(FIELDS.time), 'yyyy-MM-dd HH:mm'), due: g(H.due) ? dtxt_(g(H.due), 'MM-dd(E)') : '',
    replied: g(H.replied) ? dtxt_(g(H.replied), 'MM-dd') : '', repliedIso: g(H.replied) ? dtxt_(g(H.replied)) : '', next: g(H.next) ? dtxt_(g(H.next), 'MM-dd(E)') : '', nextIso: g(H.next) ? dtxt_(g(H.next)) : '' });
  const hs = histSheet_(), hv = hs.getLastRow() < 2 ? [] : hs.getRange(2, 1, hs.getLastRow() - 1, HIST_LABELS.length).getValues();
  const hist = hv.filter((x) => inqKey_(x[1]) === key).map((x) => ({ at: dtxt_(x[0], 'yyyy-MM-dd HH:mm'), owner: String(x[3] || ''), stage: String(x[4] || ''),
    next: x[5] ? dtxt_(x[5], 'MM-dd') : '', replied: x[6] ? dtxt_(x[6], 'MM-dd') : '', memo: String(x[7] || ''), by: String(x[8] || ''), via: String(x[9] || '') })).reverse();
  return { inq: inq, hist: hist };
}
function detailSave(p) {
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const d = detailRows_(), i = d.v.findIndex((x) => inqKey_(x[d.c[FIELDS.time] - 1]) === p.key);
    if (i < 0) throw new Error('문의를 찾을 수 없습니다. 창을 닫고 다시 열어 주세요.');
    const sh = d.sh, c = d.c, r = i + 2, o = rowObj_(sh, c, r), who = (Session.getActiveUser().getEmail() || ''), by = userName_(who), done = [];
    const via = p.via === '휴대폰' ? '휴대폰' : '문의 상세';
    const ISO = /^\d{4}-\d{2}-\d{2}$/, toDate = (t) => { const ps = t.split('-'); return new Date(+ps[0], +ps[1] - 1, +ps[2]); };
    p.next = ISO.test(String(p.next || '')) ? p.next : ''; p.replied = p.replied === undefined ? undefined : (ISO.test(String(p.replied || '')) ? p.replied : '');
    if (FINAL_STAGES.test(String(p.stage || '')) || NA_STAGE.test(String(p.stage || ''))) p.next = ''; // 종료·해당 없음 단계는 다음 조치일을 비움
    const repOld = o[H.replied] ? dtxt_(o[H.replied]) : '';
    if (p.replied) { const t = new Date(); t.setHours(23, 59, 59, 999); if (toDate(p.replied) > t) throw new Error('회신일은 오늘 이후 날짜로 넣을 수 없습니다.'); }
    const set = (h, val, label) => { if (!c[h]) return; const before = o[h]; sh.getRange(r, c[h]).setValue(val); o[h] = val; log_(SHEET, sh.getRange(r, c[h]).getA1Notation(), o[FIELDS.company], h, before instanceof Date ? fmtD_(before) : before, val instanceof Date ? fmtD_(val) : val, who, via); done.push(label); };
    const ownerCh = p.owner !== String(o[H.owner] || ''), stageCh = p.stage !== String(o[H.stage] || '');
    if (ownerCh) { set(H.owner, p.owner, '사내 담당'); stampAck_(sh, c, r, o); }
    if (stageCh) set(H.stage, p.stage, '진행 단계');
    const nextOld = o[H.next] ? dtxt_(o[H.next]) : '';
    if ((p.next || '') !== nextOld) set(H.next, p.next ? toDate(p.next) : '', '다음 조치일');
    if (p.replied !== undefined && p.replied !== repOld) set(H.replied, p.replied ? toDate(p.replied) : '', '회신일'); // 회신일 직접 입력·정정 (비우면 아래 자동 처리 규칙을 따름)
    if (p.memo) set(H.memo, p.memo, '처리 메모');
    if (stageCh && NA_STAGE.test(p.stage)) closeNA_(sh, c, r, o, who);
    else if (stageCh || ownerCh) autoReplied_(sh, c, r, o, who, stageCh && repliedStages_().indexOf(p.stage) >= 0, stageCh);
    const o2 = rowObj_(sh, c, r);
    if (c[H.updated]) sh.getRange(r, c[H.updated]).setValue(new Date());
    histAdd_(o2, p.memo, by, via, o2[H.replied] && dtxt_(o2[H.replied]) !== repOld ? o2[H.replied] : '');
    SpreadsheetApp.flush();
    try { buildHistoryView_(); } catch (err) {}
    return { msg: '저장했습니다 (' + (done.join('·') || '메모') + ')', list: detailInit().list, detail: detailGet(p.key) };
  } finally { lock.releaseLock(); }
}


// ── 이력 보기 탭: 진행 이력을 문의별로 묶어 보기 좋게 다시 그림 (보기 전용, 원본은 진행 이력 탭) ──
// 진행 중(회신 기한 순) → 완료·해당 없음(최근 접수 순). 저장할 때·1시간마다·메뉴 "이력 보기 새로고침"으로 갱신
const VIEW_SHEET = '이력 보기';
function 이력보기새로고침() { buildHistoryView_(); try { ss_().toast('이력 보기 탭을 새로 그렸습니다.', '이력 보기', 4); } catch (err) {} }
function historyViewRows_(flt) {
  flt = flt || {};
  const tz = Session.getScriptTimeZone(), d = detailRows_(), g = (r, h) => (d.c[h] ? r[d.c[h] - 1] : ''), today = new Date(); today.setHours(0, 0, 0, 0);
  let inqs = d.v.filter((r) => String(g(r, FIELDS.company)).trim() && g(r, FIELDS.time)).map((r) => {
    const v = inqView_(d.c, r), due = asDate_(g(r, H.due)), rep = asDate_(g(r, H.replied));
    return Object.assign(v, { dueD: due, rep: rep, t: asDate_(g(r, FIELDS.time)), prod: String(g(r, FIELDS.category) || catName_(g(r, FIELDS.product)) || '') });
  });
  const late_ = (x) => x.dueD && x.dueD < today && !x.rep;
  const pass = (x) => (!flt.team || teamsOf_(x.team).indexOf(flt.team) >= 0) && (!flt.stage || (x.stage || '신규') === flt.stage) && (!flt.owner || (flt.owner === '배정 예정' ? !x.owner : x.owner === flt.owner)) &&
    (!flt.state || (flt.state === '진행 중' ? x.open : flt.state === '업데이트 필요' ? (x.open && late_(x)) : !x.open));
  const all = inqs.length; inqs = inqs.filter(pass);
  const openL = inqs.filter((x) => x.open).sort((a, b) => (a.dueD ? a.dueD.getTime() : 9e15) - (b.dueD ? b.dueD.getTime() : 9e15));
  const doneL = inqs.filter((x) => !x.open).sort((a, b) => (b.t ? b.t.getTime() : 0) - (a.t ? a.t.getTime() : 0));
  const hs = histSheet_(), hv = hs.getLastRow() < 2 ? [] : hs.getRange(2, 1, hs.getLastRow() - 1, HIST_LABELS.length).getValues(), by = {};
  hv.forEach((x) => { if (histEmpty_(x)) return; const k = inqKey_(x[1]); (by[k] = by[k] || []).push(x); });
  const f = (v, fm) => (v ? dtxt_(v, fm) : ''), rows = [], kinds = [], meta = [];
  const push = (r, k, m) => { rows.push(r); kinds.push(k); meta.push(m || {}); };
  const stOf = (x) => { const late = late_(x); return x.open ? (late ? ((!x.owner || x.stage === '신규' || !x.stage) ? '진행 시 업데이트 요함' : '업데이트 필요') : '진행 중') : (NA_STAGE.test(x.stage) ? '해당 없음' : '완료'); };
  const nOpen = inqs.filter((x) => x.open).length, nWarn = inqs.filter((x) => x.open && late_(x)).length;
  push(['📋 진행 이력 보기   ·   진행 중 ' + nOpen + '건  ·  업데이트 필요 ' + nWarn + '건  ·  완료 ' + (inqs.length - nOpen) + '건   ·   갱신 ' + Utilities.formatDate(new Date(), tz, 'MM-dd HH:mm') + '   (자동 생성 — 입력은 📋 문의 관리 → 문의 상세)', '', '', '', '', ''], 'top');
  push(['담당 팀', flt.team || '전체', '진행 단계', flt.stage || '전체', '◀ 노란 칸을 눌러 필터 선택 (전체 = 해제)  ·  표시 ' + inqs.length + ' / ' + all + '건', ''], 'filter');
  push(['상태', flt.state || '전체', '사내 담당', flt.owner || '전체', '', ''], 'filter');
  push(['일시', '사내 담당', '진행 단계', '다음 조치일', '진행 내용', '입력자 · 경로'], 'head');
  const block = (x) => {
    const st = stOf(x), card = st === '진행 중' ? 'open' : st === '완료' || st === '해당 없음' ? 'done' : 'warn';
    push([st, x.company, '', [x.prod || '제품 미정', x.owner || '담당자 배정 예정', x.stage || '신규'].join('  ·  '), '',
      (x.dueD ? '기한 ' + f(x.dueD, 'MM-dd') : '') + (x.rep ? '  ·  회신 ' + f(x.rep, 'MM-dd') : '')], 'title', { card: card, st: st });
    const ev = (by[x.key] || []).slice().sort((a, b) => String(inqKey_(b[0])).localeCompare(String(inqKey_(a[0])))); // 최신 먼저
    if (!ev.length) push(['', '', '', '', '(기록 없음)', ''], 'ev', { card: card });
    ev.forEach((e, i) => push([f(e[0], 'MM-dd HH:mm'), String(e[3] || ''), String(e[4] || ''), e[5] ? f(e[5], 'MM-dd') : '',
      String(e[7] || '') + (e[6] ? (e[7] ? '  ' : '') + '[회신 ' + f(e[6], 'MM-dd') + ']' : ''), [e[8], e[9]].filter(Boolean).map(String).join(' · ')], 'ev', { card: card, stage: String(e[4] || ''), latest: i === 0 }));
    push(['', '', '', '', '', ''], 'gap');
  };
  if (openL.length) { push(['▼ 진행 중 ' + openL.length + '건  —  회신 기한 빠른 순', '', '', '', '', ''], 'sec'); openL.forEach((x) => block(x)); }
  if (doneL.length) { push(['▼ 완료 · 해당 없음 ' + doneL.length + '건  —  최근 접수 순', '', '', '', '', ''], 'sec-done'); doneL.forEach((x) => block(x)); }
  return { rows: rows, kinds: kinds, meta: meta };
}
function viewFilters_(sh) {
  if (!sh || sh.getLastRow() < 3) return {};
  const v = sh.getRange(2, 1, 2, 4).getDisplayValues(), z = (x) => (String(x || '').trim() === '전체' ? '' : String(x || '').trim());
  return String(v[0][0]).trim() === '담당 팀' ? { team: z(v[0][1]), stage: z(v[0][3]), state: z(v[1][1]), owner: z(v[1][3]) } : {};
}
function buildHistoryView_() {
  const ss = ss_();
  let sh = ss.getSheetByName(VIEW_SHEET);
  const R = historyViewRows_(viewFilters_(sh));
  if (!sh) {
    const h = ss.getSheetByName(HIST_SHEET); sh = ss.insertSheet(VIEW_SHEET, h ? h.getIndex() - 1 : ss.getNumSheets());
    try { sh.protect().setDescription('이력 보기는 자동 생성 (입력은 📋 문의 관리 → 문의 상세)').setWarningOnly(true); } catch (err) {}
    sh.setTabColor('#1e3a8a');
  }
  const n = R.rows.length;
  try { sh.getRange(1, 1, Math.max(sh.getMaxRows(), 1), 6).breakApart(); } catch (err) {}
  sh.clear();
  if (sh.getMaxRows() < n + 5) sh.insertRowsAfter(sh.getMaxRows(), n + 5 - sh.getMaxRows());
  sh.getRange(1, 1, n, 6).setNumberFormat('@').setValues(R.rows).setVerticalAlignment('middle').setFontSize(10).setWrap(true).setFontColor('#0f172a').setFontFamily('Malgun Gothic');
  [128, 110, 150, 82, 420, 150].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setFrozenRows(4); sh.setHiddenGridlines(true);
  try { // 필터 드롭다운 (B2 담당 팀 · D2 진행 단계 · B3 상태 · D3 사내 담당)
    const set = ss.getSheetByName(SET_SHEET), col = (a1) => ['전체'].concat(set.getRange(a1).getValues().map((x) => String(x[0]).trim()).filter(Boolean));
    const dv = (list) => SpreadsheetApp.newDataValidation().requireValueInList(list.filter((x, i, a) => a.indexOf(x) === i), true).setAllowInvalid(false).build();
    sh.getRange('B2').setDataValidation(dv(col('I2:I12').concat(['관리자'])));
    sh.getRange('D2').setDataValidation(dv(['전체', '신규'].concat(col('T2:T15').slice(1))));
    sh.getRange('B3').setDataValidation(dv(['전체', '진행 중', '업데이트 필요', '완료·해당 없음']));
    sh.getRange('D3').setDataValidation(dv(col('A2:A30').concat(['배정 예정'])));
    sh.getRangeList(['A2', 'C2', 'A3', 'C3']).setFontWeight('bold').setFontColor('#1e3a8a').setHorizontalAlignment('right');
    sh.getRangeList(['B2', 'D2', 'B3', 'D3']).setBackground('#fff7d6').setFontWeight('bold').setBorder(true, true, true, true, null, null, '#f59e0b', SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange('E2:F3').setFontColor('#64748b').setFontSize(9);
  } catch (err) {}
  try { recentHistCol_(); } catch (err) {}
  viewStyle_(sh, R);
}
// 이력 보기 서식: 같은 서식끼리 묶어 한 번에 적용 (색 = 상태·진행 단계)
const VIEW_CARD = { open: { bg: '#eef2ff', bar: '#4f46e5', chip: '#c7d2fe', chipFg: '#312e81' }, warn: { bg: '#fffbeb', bar: '#f59e0b', chip: '#fde68a', chipFg: '#92400e' }, done: { bg: '#f8fafc', bar: '#cbd5e1', chip: '#e2e8f0', chipFg: '#64748b' } };
function stageColor_(s) {
  s = String(s || '');
  if (/^수주/.test(s)) return ['#dcfce7', '#166534'];
  if (/^(진행 종료|실주)/.test(s)) return ['#e5e7eb', '#374151'];
  if (/^보류/.test(s)) return ['#f3e8ff', '#6b21a8'];
  if (/^해당 없음/.test(s)) return ['#f1f5f9', '#94a3b8'];
  if (/^(견적 발송|협의 중)/.test(s)) return ['#e0e7ff', '#3730a3'];
  if (/^(문의 확인|견적 검토)/.test(s)) return ['#dbeafe', '#1e40af'];
  if (/^신규/.test(s)) return ['#f1f5f9', '#475569'];
  return null;
}
function viewStyle_(sh, R) {
  const g = {}, add = (key, a1) => { (g[key] = g[key] || []).push(a1); }, row = (r, c1, c2) => String.fromCharCode(64 + c1) + r + ':' + String.fromCharCode(64 + c2) + r;
  const merges = [], heights = {};
  R.kinds.forEach((k, i) => {
    const r = i + 1, m = R.meta[i] || {};
    if (k === 'top') { add('top', row(r, 1, 6)); merges.push(row(r, 1, 6)); heights[r] = 34; }
    else if (k === 'head') { add('head', row(r, 1, 6)); heights[r] = 24; }
    else if (k === 'sec' || k === 'sec-done') { add(k, row(r, 1, 6)); merges.push(row(r, 1, 6)); heights[r] = 30; }
    else if (k === 'title') {
      const c = m.card || 'open'; add('title|' + c, row(r, 1, 6)); add('chip|' + c, 'A' + r); add('company', 'B' + r); add('tmeta', 'D' + r); add('tdue', 'F' + r);
      merges.push(row(r, 2, 3), row(r, 4, 5)); heights[r] = 30;
    } else if (k === 'ev') {
      const c = m.card || 'open'; add('ev', row(r, 1, 6)); add('bar|' + c, 'A' + r); add('evdate', 'A' + r); add('evsub', 'F' + r); add('evctr', 'D' + r);
      if (m.latest) add('latest', 'B' + r + ':E' + r);
      const sc = stageColor_(m.stage); if (sc) add('stage|' + sc.join('|'), 'C' + r);
    } else if (k === 'gap') heights[r] = 10;
  });
  const L = (k) => (g[k] && g[k].length ? sh.getRangeList(g[k]) : null), SOLID = SpreadsheetApp.BorderStyle.SOLID, THICK = SpreadsheetApp.BorderStyle.SOLID_THICK;
  let x;
  if ((x = L('top'))) x.setFontWeight('bold').setFontSize(12).setFontColor('#ffffff').setBackground('#1e3a8a');
  if ((x = L('head'))) x.setFontWeight('bold').setFontSize(9).setFontColor('#475569').setBackground('#f1f5f9').setHorizontalAlignment('center').setBorder(null, null, true, null, null, null, '#94a3b8', SOLID);
  if ((x = L('sec'))) x.setFontWeight('bold').setFontSize(11).setFontColor('#ffffff').setBackground('#4f46e5');
  if ((x = L('sec-done'))) x.setFontWeight('bold').setFontSize(11).setFontColor('#ffffff').setBackground('#94a3b8');
  Object.keys(VIEW_CARD).forEach((c) => {
    const v = VIEW_CARD[c];
    if ((x = L('title|' + c))) x.setBackground(v.bg).setBorder(true, null, null, null, null, null, v.bar, SOLID);
    if ((x = L('chip|' + c))) x.setBackground(v.chip).setFontColor(v.chipFg).setFontWeight('bold').setFontSize(9).setHorizontalAlignment('center').setBorder(null, true, null, null, null, null, v.bar, THICK);
    if ((x = L('bar|' + c))) x.setBorder(null, true, null, null, null, null, v.bar, THICK);
  });
  if ((x = L('company'))) x.setFontWeight('bold').setFontSize(11).setFontColor('#0f172a');
  if ((x = L('tmeta'))) x.setFontColor('#475569').setFontSize(9);
  if ((x = L('tdue'))) x.setFontColor('#475569').setFontSize(9).setHorizontalAlignment('right');
  if ((x = L('ev'))) x.setFontSize(9).setBorder(null, null, true, null, null, null, '#e2e8f0', SOLID);
  if ((x = L('evdate'))) x.setFontColor('#64748b').setHorizontalAlignment('center');
  if ((x = L('evctr'))) x.setHorizontalAlignment('center');
  if ((x = L('evsub'))) x.setFontColor('#94a3b8').setFontSize(8);
  if ((x = L('latest'))) x.setFontWeight('bold');
  Object.keys(g).filter((k) => k.indexOf('stage|') === 0).forEach((k) => { const p = k.split('|'); L(k).setBackground(p[1]).setFontColor(p[2]).setFontWeight('bold').setHorizontalAlignment('center'); });
  merges.forEach((a) => { try { sh.getRange(a).merge(); } catch (err) {} });
  try { sh.autoResizeRows(1, sh.getMaxRows()); } catch (err) {} // 이전 그리기의 줄 높이 초기화 + 내용에 맞춤
  Object.keys(heights).forEach((r) => { try { sh.setRowHeight(Number(r), heights[r]); } catch (err) {} });
}

// 문의 탭 "처리 이력" 칸: 문의별 전체 진행 이력, 최신 순 (이력 보기 갱신 때 같이 갱신). 예전 이름 "최근 이력" 칸이 있으면 이름만 바꿔 씀
function recentHistCol_() {
  const sh = sheet_(), c = cols_(sh), n = sh.getLastRow(); if (n < 2) return;
  let col = c['처리 이력'] || c['최근 이력'];
  if (col && !c['처리 이력']) sh.getRange(1, col).setValue('처리 이력');
  if (!col) { col = sh.getLastColumn() + 1; sh.getRange(1, col).setValue('처리 이력').setFontWeight('bold').setFontColor('#ffffff').setBackground('#1e3a8a').setWrap(true); sh.setColumnWidth(col, 320); }
  const hs = histSheet_(), hv = hs.getLastRow() < 2 ? [] : hs.getRange(2, 1, hs.getLastRow() - 1, HIST_LABELS.length).getValues(), by = {};
  hv.forEach((x) => { if (histEmpty_(x)) return; const k = inqKey_(x[1]); (by[k] = by[k] || []).push(x); });
  const keys = sh.getRange(2, c[FIELDS.time], n - 1, 1).getValues().map((r) => inqKey_(r[0]));
  const out = keys.map((k) => {
    if (!k) return [''];
    const ev = (by[k] || []).slice().sort((a, b) => String(inqKey_(b[0])).localeCompare(String(inqKey_(a[0])))); // 전체, 최신 순
    const cut = (t, m) => (t.length > m ? t.slice(0, m) + '…' : t);
    return [ev.map((e) => [dtxt_(e[0], 'MM-dd'), String(e[3] || ''), String(e[4] || ''), e[5] ? '다음 조치 ' + dtxt_(e[5], 'MM-dd') : '', e[6] ? '회신 ' + dtxt_(e[6], 'MM-dd') : '', cut(String(e[7] || ''), 40)].filter(Boolean).join(' · ')).join('\n')];
  });
  sh.getRange(2, col, out.length, 1).setValues(out).setWrap(true).setVerticalAlignment('top').setFontSize(9);
}
// 문의 상세 창 화면 (HTML). 수정 시 저장소 docs/inquiry-board-apps-script.gs 에서
const DETAIL_HTML = String.raw`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><base target="_top">
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#0f172a;--sub:#64748b;--line:#e5e7eb;--brand:#1e3a8a;--accent:#f59e0b;--red:#dc2626;--green:#059669;--blue:#2563eb}
*{box-sizing:border-box}body{margin:0;font-family:'Pretendard','Noto Sans KR','Malgun Gothic',sans-serif;color:var(--ink);background:var(--bg);font-size:13px}
.app{display:grid;grid-template-columns:270px 1fr;height:100vh}
.side{border-right:1px solid var(--line);background:#fff;display:flex;flex-direction:column;min-height:0}
.side h1{font-size:14px;margin:0;padding:14px 14px 8px;color:var(--brand)}
.search{margin:0 12px 8px;padding:7px 10px;border:1px solid var(--line);border-radius:8px;font:inherit}
.chips{display:flex;gap:6px;padding:0 12px 8px}.chip{border:1px solid var(--line);background:#fff;border-radius:999px;padding:3px 10px;cursor:pointer;font:inherit;font-size:12px;color:var(--sub)}
.chip.on{background:var(--brand);border-color:var(--brand);color:#fff}
.list{overflow:auto;flex:1;padding:0 8px 8px}
.item{padding:9px 10px;border-radius:8px;cursor:pointer;margin-bottom:2px;border:1px solid transparent}
.item:hover{background:#f1f5f9}.item.on{background:#eef2ff;border-color:#c7d2fe}
.item .co{font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item .meta{font-size:11.5px;color:var(--sub);margin-top:3px;display:flex;gap:6px;flex-wrap:wrap}
.main{overflow:auto;padding:18px 22px;min-width:0}
.badge{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:#f1f5f9;color:#334155}
.b-new{background:#dbeafe;color:#1d4ed8}.b-ing{background:#fef3c7;color:#92400e}.b-done{background:#dcfce7;color:#166534}.b-over{background:#fee2e2;color:#b91c1c}.b-na{background:#f1f5f9;color:#64748b}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.head h2{margin:0;font-size:19px}.head .sub{color:var(--sub);font-size:12px;margin-top:4px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-top:12px}
.card h3{margin:0 0 10px;font-size:12.5px;color:var(--brand);letter-spacing:.2px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px 16px}
.f .l{font-size:11px;color:var(--sub)}.f .v{font-weight:600;margin-top:2px;word-break:break-all}
.msg{white-space:pre-wrap;line-height:1.6;background:#f8fafc;border-radius:8px;padding:10px 12px;max-height:150px;overflow:auto}
.form{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px}
.form label{font-size:11.5px;color:var(--sub);font-weight:700;display:block;margin-bottom:4px}
.form label b{color:var(--accent)}
.form select,.form input,.form textarea{width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;background:#fffdf5}
.form textarea{min-height:64px;resize:vertical}.full{grid-column:1/-1}
.cur{font-size:11px;color:var(--sub);margin-top:3px}
.btns{display:flex;justify-content:flex-end;gap:8px;align-items:center;margin-top:10px}
.btn{border:0;background:var(--brand);color:#fff;border-radius:8px;padding:9px 18px;font:inherit;font-weight:700;cursor:pointer}
.btn:disabled{opacity:.5;cursor:default}.note{font-size:12px;color:var(--sub)}
.tl{position:relative;margin-left:8px;padding-left:18px;border-left:2px solid var(--line)}
.ev{position:relative;padding:0 0 14px}.ev:before{content:"";position:absolute;left:-25px;top:3px;width:10px;height:10px;border-radius:50%;background:#fff;border:2px solid var(--brand)}
.ev.first:before{background:var(--accent);border-color:var(--accent)}
.ev .t{font-size:11.5px;color:var(--sub)}.ev .c{margin-top:3px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ev .m{margin-top:4px;white-space:pre-wrap;line-height:1.5}
.empty{color:var(--sub);padding:40px;text-align:center}
.form{grid-template-columns:repeat(4,1fr)}
.card.in{border-color:#c7d2fe;box-shadow:0 1px 4px rgba(30,58,138,.08)}
.qds,.qps{display:flex;gap:4px;flex-wrap:wrap;margin-top:4px}.qps{margin:0 0 6px}
.qd,.qp,.cp{border:1px solid #cbd5e1;background:#fff;border-radius:999px;padding:2px 8px;font:inherit;font-size:11px;color:#334155;cursor:pointer}
.qd:hover,.qp:hover,.cp:hover{background:#eef2ff;border-color:#a5b4fc}.qd:disabled{opacity:.4;cursor:default}
.cp{margin-left:4px;font-weight:400}.f .v a{color:var(--blue)}
.form input:disabled{background:#f1f5f9;color:#94a3b8}
.hint{color:#b45309;font-weight:700}.red{color:var(--red)}.item .meta .warn{color:var(--red);font-weight:700}
.btn.ghost{background:#fff;color:var(--ink);border:1px solid #cbd5e1}
.ask{position:fixed;inset:0;background:rgba(15,23,42,.45);display:none;align-items:center;justify-content:center;z-index:9}.ask.on{display:flex}
.ask .box{background:#fff;border-radius:12px;padding:18px 20px;width:420px;max-width:90vw;box-shadow:0 10px 30px rgba(0,0,0,.25)}.ask .q{font-size:13.5px;line-height:1.6}
.toast{position:fixed;right:18px;bottom:18px;background:#0f172a;color:#fff;padding:10px 14px;border-radius:8px;font-size:12.5px;opacity:0;transition:.2s}.toast.on{opacity:1}
</style></head><body>
<div class="app">
  <div class="side">
    <h1>문의 목록</h1>
    <input class="search" id="q" placeholder="회사명·제품·담당자 검색">
    <div class="chips"><button class="chip" data-f="mine" id="chip-mine" hidden>내 담당</button><button class="chip on" data-f="open">진행 중</button><button class="chip" data-f="all">전체</button></div>
    <div class="list" id="list"></div>
  </div>
  <div class="main" id="main"><div class="empty">불러오는 중…</div></div>
</div>
<div class="ask" id="ask"><div class="box"><div class="q" id="ask-q"></div><div class="btns"><button class="btn ghost" id="ask-no">돌아가기</button><button class="btn" id="ask-yes">계속</button></div></div></div>
<div class="toast" id="toast"></div>
<script>
var S = { list: [], owners: [], stages: [], me: '', sel: '__INIT__', filter: 'open', cur: null, snap: null };
var FINAL = /^(수주|진행 종료|실주|해당 없음)/; // 종료 단계: 다음 조치일을 쓰지 않음
var QUICK = ['고객과 통화함', '메일로 회신함', '견적서 발송함', '부재중 — 재연락 예정', '고객 회신 대기 중'];
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function el(id){return document.getElementById(id);}
function badge(st, over){ if(over) return '<span class="badge b-over">기한 초과</span>'; var m={'신규':'b-new','처리중':'b-ing','완료':'b-done'}; return '<span class="badge '+(m[st]||'')+'">'+esc(st||'-')+'</span>'; }
function stageBadge(s){ if(!s) return ''; var na=/^해당 없음/.test(s); return '<span class="badge '+(na?'b-na':'')+'">'+esc(s)+'</span>'; }
function toast(t){var e=el('toast');e.textContent=t;e.className='toast on';setTimeout(function(){e.className='toast';},2600);}
function run(fn, arg, ok){ google.script.run.withSuccessHandler(ok).withFailureHandler(function(e){toast('오류: '+(e&&e.message||e));var b=el('save');if(b){b.disabled=false;b.textContent='저장';}})[fn](arg); }
function ask(msg, yes, yesLabel){ el('ask-q').textContent=msg; el('ask-yes').textContent=yesLabel||'계속'; el('ask').className='ask on'; el('ask-yes').onclick=function(){el('ask').className='ask';yes();}; el('ask-no').onclick=function(){el('ask').className='ask';}; }
function iso(d){ return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2); }
function plusDays(n){ var d=new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()+n); if(d.getDay()===6) d.setDate(d.getDate()+2); else if(d.getDay()===0) d.setDate(d.getDate()+1); return iso(d); } // 주말이면 다음 월요일
function copy(t){ var done=function(){toast('복사했습니다: '+t);};
  try{ if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(t).then(done,function(){fallbackCopy(t,done);}); return; } }catch(e){}
  fallbackCopy(t,done); }
function fallbackCopy(t,done){ var a=document.createElement('textarea'); a.value=t; a.style.position='fixed'; a.style.opacity='0'; document.body.appendChild(a); a.select(); try{ document.execCommand('copy'); done(); }catch(e){ toast('복사하지 못했습니다. 직접 선택해 복사해 주세요'); } document.body.removeChild(a); }
function shown(){
  var q=el('q').value.trim().toLowerCase();
  var a=S.list.filter(function(x){ return (S.filter==='all'||(S.filter==='mine'?(S.me&&x.owner===S.me):x.open)) && (!q||(x.company+' '+x.product+' '+x.owner).toLowerCase().indexOf(q)>=0); });
  return a.filter(function(x){return x.over;}).concat(a.filter(function(x){return !x.over;})); // 기한 초과 건을 맨 위로
}
function renderList(){
  var n={ mine:S.list.filter(function(x){return S.me&&x.owner===S.me;}).length, open:S.list.filter(function(x){return x.open;}).length, all:S.list.length };
  Array.prototype.forEach.call(document.querySelectorAll('.chip'),function(c){ var f=c.getAttribute('data-f'); c.textContent={mine:'내 담당',open:'진행 중',all:'전체'}[f]+' '+n[f]; });
  el('chip-mine').hidden=!S.me||S.owners.indexOf(S.me)<0;
  var h=shown().map(function(x){
    return '<div class="item'+(x.key===S.sel?' on':'')+'" data-k="'+esc(x.key)+'"><div class="co">'+esc(x.company)+'</div><div class="meta">'+badge(x.status,x.over)+'<span>'+esc(x.product||'')+'</span><span>기한 '+esc(x.due||'-')+'</span></div>'+
      '<div class="meta"><span class="'+(x.owner?'':'warn')+'">👤 '+esc(x.owner||'담당 미지정')+'</span>'+(x.stage?'<span>'+esc(x.stage)+'</span>':'')+'</div></div>';
  }).join('');
  el('list').innerHTML=h||'<div class="empty">해당 문의 없음</div>';
}
function opt(list, v){ return '<option value="">선택</option>'+list.map(function(x){return '<option'+(x===v?' selected':'')+'>'+esc(x)+'</option>';}).join(''); }
function formVals(){ return { owner:el('owner').value, stage:el('stage').value, next:el('next').value, replied:el('replied').value, memo:el('memo').value.trim() }; }
function differs(s){ if(!s||!el('owner')) return false; var v=formVals(); return v.owner!==s.owner||v.stage!==s.stage||v.next!==s.next||v.replied!==s.replied||!!v.memo; }
function dirty(){ return differs(S.snap); } // 창을 연 뒤 사용자가 손댄 것이 있는지 (본인 이름 기본 선택은 제외)
function changed(){ return differs(S.base); } // 시트에 저장된 값과 다른지
function sync(){ // 단계에 따라 다음 조치일 칸·안내 문구를 맞춤
  var v=formVals(), i=S.cur.inq, fin=FINAL.test(v.stage), nx=el('next');
  nx.disabled=fin; if(fin) nx.value='';
  Array.prototype.forEach.call(document.querySelectorAll('.qd'),function(b){b.disabled=fin;});
  el('next-cur').textContent=fin?'종료 단계는 다음 조치일을 비웁니다':'현재: '+(i.next||'-');
  var h=''; var today=iso(new Date());
  if(!fin&&v.next&&v.next<today) h='다음 조치일이 지난 날짜입니다.';
  else if(v.stage!==(i.stage||'')&&!v.memo) h='단계를 바꿨습니다. 내용을 한 줄 남기면 이력을 알아보기 쉽습니다.';
  el('hint').textContent=h;
}
function renderDetail(d){
  S.cur=d; var i=d.inq;
  var f=function(l,v,x){return '<div class="f"><div class="l">'+l+'</div><div class="v">'+(x||esc(v||'-'))+'</div></div>';};
  var cp=function(v){return v?' <button class="cp" data-copy="'+esc(v)+'" title="복사">복사</button>':'';};
  var tl=d.hist.map(function(h,ix){
    var tags=[h.owner?'<span class="badge">👤 '+esc(h.owner)+'</span>':'', h.stage?stageBadge(h.stage):'', h.next?'<span class="badge">다음 조치 '+esc(h.next)+'</span>':'', h.replied?'<span class="badge b-done">회신 '+esc(h.replied)+'</span>':''].join('');
    return '<div class="ev'+(ix===0?' first':'')+'"><div class="t">'+esc(h.at)+(h.by?' · '+esc(h.by):'')+' · '+esc(h.via||'')+'</div><div class="c">'+tags+'</div>'+(h.memo?'<div class="m">'+esc(h.memo)+'</div>':'')+'</div>';
  }).join('');
  var mine=!i.owner&&S.me&&S.owners.indexOf(S.me)>=0; // 담당 미지정 건은 본인 이름을 기본 선택
  el('main').innerHTML=
   '<div class="head"><div><h2>'+esc(i.company)+'</h2><div class="sub">'+esc(i.type||'')+' · 접수 '+esc(i.time)+' · '+esc(i.team||'담당 팀 미정')+' · 회신 기한 '+esc(i.due||'-')+(i.over?' <b class="red">(초과)</b>':'')+'</div></div><div>'+badge(i.status,i.over)+' '+stageBadge(i.stage)+'</div></div>'+
   '<div class="card in"><h3>진행 입력 <span class="note">— ● 표시는 필수. 저장하면 진행 이력에 기록되고 문의 탭이 갱신됨</span></h3><div class="form">'+
     '<div><label><b>●</b> 사내 담당</label><select id="owner">'+opt(S.owners,mine?S.me:i.owner)+'</select><div class="cur">'+(mine?'미지정 → 본인으로 선택해 둠':'현재: '+esc(i.owner||'미지정'))+'</div></div>'+
     '<div><label><b>●</b> 진행 단계</label><select id="stage">'+opt(S.stages,i.stage)+'</select><div class="cur">현재: '+esc(i.stage||'-')+'</div></div>'+
     '<div><label>다음 조치일</label><input type="date" id="next" value="'+esc(i.nextIso||'')+'"><div class="qds"><button class="qd" data-d="1">내일</button><button class="qd" data-d="3">+3일</button><button class="qd" data-d="7">+7일</button><button class="qd" data-d="x">지움</button></div><div class="cur" id="next-cur"></div></div>'+
     '<div><label>회신일 (비우면 자동)</label><input type="date" id="replied" max="'+iso(new Date())+'" value="'+esc(i.repliedIso||'')+'"><div class="cur">고객에게 처음 회신한 날. 현재: '+esc(i.replied||'-')+'</div></div>'+
     '<div class="full"><label>내용 (통화·메일·견적 등 이번 진행 내용)</label><div class="qps">'+QUICK.map(function(t){return '<button class="qp">'+esc(t)+'</button>';}).join('')+'</div><textarea id="memo" placeholder="예) 고객과 통화, 납기 2달 가능 여부 확인 요청"></textarea></div>'+
   '</div><div class="btns"><span class="note hint" id="hint"></span><button class="btn" id="save">저장</button></div></div>'+
   '<div class="card"><h3>기본 정보</h3><div class="grid">'+f('고객 담당자',i.name+(i.title?' '+i.title:''))+
     f('연락처',i.phone,i.phone?esc(i.phone)+cp(i.phone):'')+
     f('이메일',i.email,i.email?'<a href="mailto:'+esc(i.email)+'" target="_blank" rel="noopener">'+esc(i.email)+'</a>'+cp(i.email):'')+
     f('제품 분류',i.category)+f('관심 제품',i.product)+f('수량·납기',i.qty)+f('회신 기한',i.due+(i.over?' (초과)':''))+f('회신일',i.replied)+'</div></div>'+
   '<div class="card"><h3>고객 문의 내용</h3><div class="msg">'+esc(i.message||'(내용 없음)')+'</div></div>'+
   '<div class="card"><h3>진행 이력 ('+d.hist.length+'건, 최신순)</h3>'+(tl?'<div class="tl">'+tl+'</div>':'<div class="note">이력 없음</div>')+'</div>';
  el('save').onclick=save;
  S.base={ owner:i.owner||'', stage:i.stage||'', next:i.nextIso||'', replied:i.repliedIso||'', memo:'' };
  ['owner','stage','next','replied','memo'].forEach(function(k){ el(k).oninput=sync; el(k).onchange=sync; });
  sync(); S.snap=formVals(); S.snap.memo=''; el('main').scrollTop=0;
}
function load(key){ S.sel=key; S.snap=null; S.base=null; renderList(); el('main').innerHTML='<div class="empty">불러오는 중…</div>'; run('detailGet', key, renderDetail); }
function pick(key){ if(key===S.sel) return; if(dirty()) ask('저장하지 않은 입력이 있습니다. 저장하지 않고 다른 문의로 넘어갈까요?', function(){load(key);}, '넘어가기'); else load(key); }
function save(){
  var p=formVals(), i=S.cur.inq, fin=FINAL.test(p.stage); p.key=S.sel; if(fin) p.next='';
  if(!changed()){toast('바뀐 내용이 없습니다');return;}
  if(!p.owner||!p.stage){toast('사내 담당과 진행 단계를 선택해 주세요');return;}
  var today=iso(new Date());
  if(p.replied&&p.replied>today){toast('회신일은 오늘 이후 날짜로 넣을 수 없습니다');return;}
  var go=function(){ el('save').disabled=true; el('save').textContent='저장 중…';
    run('detailSave', p, function(r){ toast(r.msg||'저장했습니다'); S.list=r.list||S.list; renderList(); renderDetail(r.detail); }); };
  if(!fin&&!p.next) ask('다음 조치일이 비어 있습니다. 다음에 언제 무엇을 할지 날짜를 넣으면 알림·현황에 반영됩니다. 그대로 저장할까요?', go, '그대로 저장');
  else if(!fin&&p.next<today) ask('다음 조치일('+p.next+')이 지난 날짜입니다. 그대로 저장할까요?', go, '그대로 저장');
  else go();
}
el('list').onclick=function(e){var it=e.target.closest('.item');if(it)pick(it.getAttribute('data-k'));};
el('main').onclick=function(e){
  var t=e.target;
  if(t.classList.contains('cp')){ copy(t.getAttribute('data-copy')); }
  else if(t.classList.contains('qd')){ var d=t.getAttribute('data-d'); el('next').value=d==='x'?'':plusDays(+d); sync(); }
  else if(t.classList.contains('qp')){ var m=el('memo'); m.value=(m.value.trim()?m.value.replace(/\s+$/,'')+'\n':'')+t.textContent; m.focus(); sync(); }
};
el('q').oninput=renderList;
Array.prototype.forEach.call(document.querySelectorAll('.chip'),function(c){c.onclick=function(){S.filter=c.getAttribute('data-f');Array.prototype.forEach.call(document.querySelectorAll('.chip'),function(x){x.classList.toggle('on',x===c);});renderList();};});
run('detailInit', null, function(r){ S.list=r.list; S.owners=r.owners; S.stages=r.stages; S.me=r.me||''; if(S.sel==='__'+'INIT__'||!S.sel){var f=shown()[0]||S.list[0]; S.sel=f?f.key:'';} if(S.sel) load(S.sel); else {renderList(); el('main').innerHTML='<div class="empty">문의가 없습니다</div>';} });
</script></body></html>
`;

// ── 휴대폰 조회 화면 (조회 전용): 웹 앱 주소 + ?view=m ──
// 접근: "다음 사용자 인증 정보로 실행 = 웹 앱에 액세스하는 사용자" 배포에서만 열림(보는 사람 본인 권한으로 시트를 읽음).
// 기존 공개 배포(본인 권한 실행)로 열면 거부 → 홈페이지 접수용 배포로는 고객 정보가 보이지 않음
function mobileUser_() {
  let me = '', eff = '';
  try { me = String(Session.getActiveUser().getEmail() || '').toLowerCase(); eff = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (err) {}
  if (!me || me !== eff) return '';
  if (isOwner_(me)) return me;
  try { // 권한 관리 탭 "사용 중"인 계정만
    const sh = ss_().getSheetByName(ACL_SHEET), c = cols_(sh);
    const ok = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), sh.getLastColumn()).getValues().some((r) => String(r[c['구글 계정'] - 1]).trim().toLowerCase() === me && String(r[c['상태'] - 1]).trim() === '사용 중');
    return ok ? me : '';
  } catch (err) { return ''; }
}
function mobileView_() {
  // 거부는 반드시 일반 텍스트(ContentService)로: HtmlService 화면을 내보내면 google.script.run 연결이 생겨
  // 공개 배포(본인 권한 실행)에서 외부인이 서버 함수를 소유자 권한으로 부를 수 있음
  if (!mobileUser_()) return ContentService.createTextOutput('SMG 문의 조회\n\n이 화면을 볼 권한이 없습니다.\n문의 시트를 공유받은 회사 구글 계정으로 로그인한 뒤, 안내받은 휴대폰 조회 주소로 다시 열어 주세요.');
  return HtmlService.createHtmlOutput(MOBILE_HTML).setTitle('SMG 문의 조회').addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}
function mobileData() {
  const me = mobileUser_(); if (!me) throw new Error('권한이 없습니다. 회사 구글 계정으로 다시 열어 주세요.');
  const d = detailRows_(), c = d.c, today = new Date(); today.setHours(0, 0, 0, 0);
  const hs = histSheet_(), hv = hs.getLastRow() < 2 ? [] : hs.getRange(2, 1, hs.getLastRow() - 1, HIST_LABELS.length).getValues(), by = {};
  hv.forEach((x) => { if (histEmpty_(x) && !String(x[7] || '').trim()) return; const k = inqKey_(x[1]); (by[k] = by[k] || []).push(x); });
  // 최근 접수 순. 진행 중은 전부, 완료·해당 없음은 남는 칸(전체 300건)까지만
  const rows = d.v.filter((r) => String(r[c[FIELDS.company] - 1] || '').trim() && r[c[FIELDS.time] - 1]).reverse().map((r) => ({ r: r, o: inqView_(c, r) }));
  let room = Math.max(300 - rows.filter((x) => x.o.open).length, 0);
  const list = rows.filter((x) => x.o.open || room-- > 0).map((x) => {
    const r = x.r, o = x.o, g = (h) => (c[h] ? r[c[h] - 1] : ''), nx = asDate_(g(H.next));
    return Object.assign(o, { time: dtxt_(g(FIELDS.time), 'yyyy-MM-dd HH:mm'), type: String(g(FIELDS.type) || ''), name: String(g(FIELDS.name) || ''), title: String(g(FIELDS.title) || ''),
      phone: String(g(FIELDS.phone) || ''), email: String(g(FIELDS.email) || ''), qty: String(g(FIELDS.qty) || ''), message: String(g(FIELDS.message) || ''),
      item: String(catName_(g(FIELDS.product)) || g(FIELDS.items) || ''), memo: String(g(H.memo) || ''), next: nx ? dtxt_(nx, 'MM-dd(E)') : '', nextIso: nx ? dtxt_(nx) : '', late: !!(nx && nx < today && o.open),
      todo: !!(nx && nx.getTime() === today.getTime() && o.open), replied: g(H.replied) ? dtxt_(g(H.replied), 'MM-dd') : '', dueFull: g(H.due) ? dtxt_(g(H.due), 'MM-dd(E)') : '',
      hist: (by[o.key] || []).slice().sort((a, b) => String(inqKey_(b[0])).localeCompare(String(inqKey_(a[0])))).map((x) => ({ at: dtxt_(x[0], 'MM-dd HH:mm'), owner: String(x[3] || ''), stage: String(x[4] || ''),
        next: x[5] ? dtxt_(x[5], 'MM-dd') : '', replied: x[6] ? dtxt_(x[6], 'MM-dd') : '', memo: String(x[7] || ''), by: String(x[8] || '') })) });
  });
  return { me: userName_(me), list: list, edit: !!mobileEditor_(), stages: mobileStages_(), at: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MM-dd HH:mm') };
}
// 휴대폰에서 입력할 수 있는 사람: 조회 권한(mobileUser_) + 권한 관리 탭의 권한이 소유자·편집자 (뷰어는 조회만)
function mobileEditor_() {
  const me = mobileUser_(); if (!me) return '';
  if (isOwner_(me)) return me;
  try {
    const sh = ss_().getSheetByName(ACL_SHEET), c = cols_(sh);
    const ok = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), sh.getLastColumn()).getValues().some((r) => String(r[c['구글 계정'] - 1]).trim().toLowerCase() === me && String(r[c['상태'] - 1]).trim() === '사용 중' && /^(소유자|편집자)$/.test(String(r[c['권한'] - 1]).trim()));
    return ok ? me : '';
  } catch (err) { return ''; }
}
// 휴대폰 입력용 진행 단계 목록 (설정 탭). "해당 없음"은 문의를 닫는 단계라 PC에서만
function mobileStages_() { try { return detailInit().stages.filter((x) => !NA_STAGE.test(x)); } catch (err) { return []; } }
// 휴대폰 입력: 진행 단계·다음 조치일·처리 메모 3개만. 저장은 PC 문의 상세와 같은 detailSave (변경 로그·진행 이력·최종 업데이트 동일)
// p = { key, stage, next('yyyy-MM-dd' 또는 ''), memo, was: { stage, next, memo } } — was는 화면을 연 시점 값 (그사이 다른 사람이 고쳤으면 거절)
function mobileSave(p) {
  const me = mobileEditor_(); if (!me) throw new Error('입력 권한이 없습니다. 조회만 가능한 계정입니다.');
  p = p || {}; const key = String(p.key || ''), was = p.was || {};
  const stage = String(p.stage == null ? '' : p.stage).trim(), next = String(p.next || '').trim(), memo = String(p.memo || '').replace(/\r/g, '').trim().slice(0, 1000);
  if (!/^\d{4}-\d{2}-\d{2}( \d{1,2}:\d{2})?$/.test(key)) throw new Error('문의를 찾을 수 없습니다. 새로고침 후 다시 열어 주세요.');
  if (next && !/^\d{4}-\d{2}-\d{2}$/.test(next)) throw new Error('다음 조치일 형식이 올바르지 않습니다.');
  const stages = mobileStages_(); if (stage && stages.indexOf(stage) < 0) throw new Error('진행 단계를 목록에서 골라 주세요.');
  const d = detailRows_(), row = d.v.find((x) => inqKey_(x[d.c[FIELDS.time] - 1]) === key); if (!row) throw new Error('문의를 찾을 수 없습니다. 새로고침 후 다시 열어 주세요.');
  const cur = inqView_(d.c, row), curNext = d.c[H.next] && row[d.c[H.next] - 1] ? dtxt_(row[d.c[H.next] - 1]) : '', curMemo = String(d.c[H.memo] ? row[d.c[H.memo] - 1] || '' : '').trim();
  if (String(was.stage || '') !== String(cur.stage || '') || String(was.next || '') !== curNext || String(was.memo || '').trim() !== curMemo) throw new Error('다른 사람이 먼저 수정했습니다. 새로고침 후 다시 입력해 주세요.');
  if (stage === String(cur.stage || '') && next === curNext && !memo) throw new Error('변경한 내용이 없습니다.');
  if (NA_STAGE.test(cur.stage)) throw new Error('해당 없음으로 닫힌 문의는 PC에서 수정해 주세요.');
  const r = detailSave({ key: key, owner: cur.owner, stage: stage, next: next, memo: memo, via: '휴대폰' });
  return { msg: r.msg };
}
// 휴대폰 조회 화면 (HTML). 수정 시 저장소 docs/inquiry-board-apps-script.gs 에서
const MOBILE_HTML = String.raw`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><base target="_top">
<style>
:root{--bg:#f4f6fa;--card:#fff;--ink:#0f172a;--sub:#64748b;--line:#e2e8f0;--brand:#1e3a8a;--red:#dc2626;--amber:#d97706;--green:#059669;--indigo:#4f46e5}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--bg);color:var(--ink);font-family:'Pretendard','Noto Sans KR','Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:16px;line-height:1.45}
button{font:inherit;color:inherit}
.top{position:relative;z-index:5;background:var(--brand);color:#fff;padding:calc(10px + env(safe-area-inset-top)) 16px 10px}
.top .row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.top h1{font-size:18px;margin:0}.top .at{font-size:13px;opacity:.85}
.rf{border:1px solid rgba(255,255,255,.45);background:transparent;color:#fff;border-radius:999px;padding:8px 14px;font-size:15px;min-height:44px}.rf:disabled{opacity:.6}
.sum{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}
.sum button{border:0;border-radius:10px;padding:8px 6px;background:rgba(255,255,255,.12);color:#fff;text-align:left}
.sum b{display:block;font-size:22px;line-height:1.1}.sum span{font-size:13px;opacity:.95}
.sum button.on{background:#fff;color:var(--brand)}
.bar{position:sticky;top:0;z-index:4;background:var(--bg);padding:10px 16px 6px}
.tabs{display:flex;gap:6px}.tab{flex:1;border:1px solid var(--line);background:#fff;border-radius:999px;padding:8px 4px;font-size:15px;min-height:44px;color:var(--sub)}
.tab.on{background:var(--ink);border-color:var(--ink);color:#fff;font-weight:700}
.tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:14px}.tile{border:1px solid var(--line);background:#fff;border-radius:12px;padding:12px;text-align:left}.tile b{display:block;font-size:28px;line-height:1.1}.tile span{font-size:14px;color:var(--sub)}.tile.r b{color:#b91c1c}.tile.a b{color:#b45309}
.sh{font-size:14.5px;font-weight:700;margin:16px 2px 6px;color:#334155}.ot{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:14.5px}.ot th{background:#f1f5f9;font-weight:700;padding:8px 6px;text-align:right}.ot td{padding:10px 6px;text-align:right;border-top:1px solid var(--line)}.ot th:first-child,.ot td:first-child{text-align:left}.ot tr[data-so]{cursor:pointer}.ot .r{color:#b91c1c;font-weight:700}
.qrow{display:flex;gap:8px;margin-top:8px}
.q{flex:1;min-width:0;border:1px solid var(--line);border-radius:10px;padding:10px 12px;font:inherit;font-size:16px;background:#fff}
.sbtn{border:1px solid var(--line);background:#fff;border-radius:10px;padding:0 12px;font-size:15px;font-weight:700;min-height:40px;white-space:nowrap;color:var(--ink)}
.fbox{background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:10px;margin-top:8px}
.fhd{display:flex;align-items:center;gap:8px;margin-bottom:8px}.fhd b{font-size:15.5px;color:#312e81}.fc{font-size:13.5px;color:var(--sub);flex:1}.fc.on{color:var(--brand);font-weight:700}
.fx{border:1px solid var(--brand);background:#fff;color:var(--brand);border-radius:10px;min-height:40px;padding:0 10px;font-weight:700;font-size:14px}
.fpn{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.fpn label{font-size:13px;color:var(--sub);display:block}
.fpn select.on{border-color:var(--brand);border-width:2px;font-weight:700}
.fpn select{width:100%;min-height:44px;border:1px solid var(--line);border-radius:10px;padding:8px;font:inherit;font-size:16px;background:#fff;color:var(--ink)}
.ed label{display:block;font-size:13.5px;color:var(--sub);margin:10px 0 4px}
.ed select,.ed input,.ed textarea{width:100%;border:1px solid var(--line);border-radius:10px;padding:10px 12px;font:inherit;font-size:16px;background:#fff;color:var(--ink);min-height:44px}
.ed textarea{min-height:96px;resize:vertical}
.ed .bt{display:flex;gap:8px;margin-top:12px}.ed .bt button{flex:1;min-height:48px;border-radius:12px;border:1px solid var(--brand);font-weight:800;font-size:16px;background:#fff;color:var(--brand)}
.ed .bt .pri{background:var(--brand);color:#fff}.ed .bt button:disabled{opacity:.5}
.ed .cf{background:#fef3c7;border-radius:10px;padding:10px 12px;font-size:14.5px;margin-top:10px;white-space:pre-wrap}
.ed .er{color:var(--red);font-size:14.5px;margin-top:10px;white-space:pre-wrap}
.list{padding:4px 16px 40px}
.card{display:block;width:100%;text-align:left;background:var(--card);border:1px solid var(--line);border-left:6px solid var(--indigo);border-radius:12px;padding:12px 14px;margin-bottom:10px}
.card.over{border-left-color:var(--red)}.card.late{border-left-color:var(--amber)}.card.done{border-left-color:#cbd5e1;opacity:.85}
.card .co{font-size:17px;font-weight:800;margin:4px 0 2px;word-break:keep-all;overflow-wrap:anywhere}
.card .mt{font-size:14.5px;color:var(--sub)}
.card .ft{display:flex;flex-wrap:wrap;gap:6px 10px;margin-top:6px;font-size:14.5px}
.chip{display:inline-block;font-size:13px;font-weight:700;border-radius:999px;padding:2px 9px;background:#eef2ff;color:#3730a3}
.c-over{background:#fee2e2;color:#b91c1c}.c-late{background:#fef3c7;color:#92400e}.c-new{background:#dbeafe;color:#1d4ed8}.c-done{background:#f1f5f9;color:#475569}.c-todo{background:#dcfce7;color:#166534}
.red{color:var(--red);font-weight:700}.amb{color:var(--amber);font-weight:700}.mute{color:var(--sub)}
.clr{border:1px solid var(--brand);background:#fff;color:var(--brand);border-radius:999px;padding:8px 14px;font-size:15px;font-weight:700;min-height:44px}
.fn{font-size:14.5px;color:#334155;background:#e0e7ff;border-radius:10px;padding:8px 12px;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:8px}.fn .clr{min-height:36px;padding:4px 12px;font-size:14px}
.empty{text-align:center;color:#475569;padding:48px 16px}
.dv{position:fixed;inset:0;z-index:10;background:var(--bg);overflow:auto;display:none}.dv.on{display:block}
.dv .hd{position:sticky;top:0;background:#fff;border-bottom:1px solid var(--line);padding:calc(8px + env(safe-area-inset-top)) 12px 10px;display:flex;align-items:center;gap:8px;z-index:2}
.back{border:0;background:#f1f5f9;border-radius:999px;padding:8px 14px;font-size:15px;font-weight:700;white-space:nowrap;flex-shrink:0;min-height:44px}
.dv .hd .t{font-weight:800;font-size:16px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.sec{background:#fff;border:1px solid var(--line);border-radius:12px;margin:12px 16px;padding:14px}
.sec h3{margin:0 0 10px;font-size:13.5px;color:var(--brand)}
.big{font-size:20px;font-weight:800;margin:0 0 6px;word-break:keep-all;overflow-wrap:anywhere}
.acts{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:12px 16px 0}
.act{display:flex;flex-direction:column;align-items:center;gap:2px;text-decoration:none;color:var(--brand);background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 4px;font-size:13px;font-weight:700}
.act i{font-style:normal;font-size:20px}.act.off{opacity:.35;pointer-events:none}
.kv{display:grid;grid-template-columns:88px 1fr;gap:8px 10px;font-size:15px}.kv dt{color:var(--sub);font-size:14.5px}.kv dd{margin:0;word-break:break-all}
.msg{white-space:pre-wrap;font-size:15px;line-height:1.6;background:#f8fafc;border-radius:8px;padding:10px 12px}
.tl{border-left:2px solid var(--line);margin-left:6px;padding-left:14px}
.ev{position:relative;padding-bottom:14px}.ev:before{content:"";position:absolute;left:-21px;top:5px;width:10px;height:10px;border-radius:50%;background:#fff;border:2px solid var(--brand)}
.ev:first-child:before{background:var(--amber);border-color:var(--amber)}
.ev .w{font-size:13.5px;color:var(--sub)}.ev .m{white-space:pre-wrap;font-size:15px;margin-top:3px}.ev .tg{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.note{font-size:13px;color:var(--sub);margin:12px 16px 28px;line-height:1.6}
.card.sel{box-shadow:0 0 0 2px var(--brand)}
@media(min-width:1024px){
html,body{height:100%;overflow:hidden}
.top{padding-left:24px;padding-right:24px}.sum{max-width:760px}
.wrap{display:grid;grid-template-columns:270px minmax(340px,1fr) minmax(420px,1.25fr);grid-template-rows:minmax(0,1fr);gap:16px;padding:0 24px;height:calc(100vh - var(--topH,120px))}
.lp{display:contents}.bar{grid-column:1;overflow:auto;min-height:0;padding:12px 0 24px}.list{grid-column:2;overflow:auto;min-height:0;padding:12px 4px 40px}
.tabs{flex-wrap:wrap}.tab{flex:1 1 44%}.fpn{grid-template-columns:1fr}
.dv{grid-column:3;position:static;display:block;inset:auto;z-index:auto;align-self:start;height:calc(100vh - var(--topH,120px) - 24px);margin:12px 0;border:1px solid var(--line);border-radius:12px;overflow:auto}
.dv .hd{border-radius:12px 12px 0 0}.dv .back{display:none}.dv .empty{padding:120px 16px}
}
.toast{position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#0f172a;color:#fff;padding:10px 16px;border-radius:999px;font-size:14px;opacity:0;transition:.2s;z-index:20;white-space:nowrap}.toast.on{opacity:1}
</style></head><body>
<div class="top" id="top"><div class="row"><div><h1>SMG 문의 조회</h1><div class="at" id="at">불러오는 중…</div></div><button class="rf" id="rf">새로고침</button></div>
<div class="sum" id="sum"></div></div>
<div class="wrap"><div class="lp" id="lp"><div class="bar" id="bar"><div class="tabs" id="tabs"></div><div class="fbox"><div class="fhd"><b>필터</b><span class="fc" id="fc"></span><button class="fx" id="fx" type="button" style="display:none">모두 지우기</button><button class="sbtn" id="sb" type="button">🔍 검색</button></div><div class="fpn" id="fpn"></div></div><div class="qrow" id="qrow" style="display:none"><input class="q" id="q" type="search" placeholder="회사·고객·제품·담당자 검색"></div></div>
<div class="list" id="list"><div class="empty">불러오는 중…</div></div></div>
<div class="dv" id="dv"></div></div>
<div class="toast" id="toast"></div>
<script>
var S={list:[],me:'',tab:'open',focus:'',q:'',edit:false,stages:[],f:{owner:'',stage:'',team:'',prod:''},sel:''};
function el(id){return document.getElementById(id);}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function toast(t){var e=el('toast');e.textContent=t;e.className='toast on';clearTimeout(toast.t);toast.t=setTimeout(function(){e.className='toast';},2200);}
var PCQ=window.matchMedia?matchMedia('(min-width:1024px)'):{matches:false};
function rank(x){return x.over?0:x.late?1:x.todo?2:x.open?3:4;}
function mine(x){return S.me&&x.owner===S.me;}
function pool(){
  var a=S.list.filter(function(x){
    if(S.tab==='mine'&&!(mine(x)&&x.open))return false; if(S.tab==='open'&&!x.open)return false;
    if(S.focus==='over'&&!x.over)return false; if(S.focus==='late'&&!(x.late||x.todo))return false; if(S.focus==='new'&&!(x.open&&!x.owner))return false;
    if(S.focus==='fresh'&&!(x.open&&x.status==='신규'))return false; if(S.focus==='prog'&&!(x.open&&x.status!=='신규'))return false; if(S.focus==='today'&&!(x.open&&x.todo))return false;
    if(S.f.owner&&(S.f.owner==='__none'?!!x.owner:x.owner!==S.f.owner))return false;
    if(S.f.stage&&(S.f.stage==='__none'?!!x.stage:x.stage!==S.f.stage))return false;
    if(S.f.team&&String(x.team||'').split(/\s*,\s*/).indexOf(S.f.team)<0)return false;
    if(S.f.prod&&String(x.product||'').split(/\s*,\s*/).indexOf(S.f.prod)<0)return false;
    return !S.q||(x.company+' '+x.product+' '+x.item+' '+x.owner+' '+x.team+' '+x.name+' '+x.phone).toLowerCase().indexOf(S.q)>=0; });
  return a.map(function(x,i){return [x,i];}).sort(function(p,q){return rank(p[0])-rank(q[0])||p[1]-q[1];}).map(function(p){return p[0];});
}
function stChip(x){ if(x.over)return '<span class="chip c-over">회신 기한 초과</span>'; if(x.late)return '<span class="chip c-late">조치일 지남</span>'; if(x.todo)return '<span class="chip c-todo">오늘 조치</span>';
  if(!x.open)return '<span class="chip c-done">'+esc(/^해당 없음/.test(x.stage)?'해당 없음':'완료')+'</span>'; if(x.status==='신규')return '<span class="chip c-new">신규</span>'; return '<span class="chip">진행 중</span>'; }
function drawTop(){
  var o=S.list.filter(function(x){return x.open;}), n={over:o.filter(function(x){return x.over;}).length, late:o.filter(function(x){return x.late||x.todo;}).length, nw:o.filter(function(x){return !x.owner;}).length};
  el('sum').innerHTML=[['over',n.over,'회신 기한 초과'],['late',n.late,'조치일 지남·오늘'],['new',n.nw,'담당 미지정']].map(function(s){return '<button data-f="'+s[0]+'" class="'+(S.focus===s[0]?'on':'')+'"><b>'+s[1]+'</b><span>'+s[2]+'</span></button>';}).join('');
  var m=S.list.filter(function(x){return mine(x)&&x.open;}).length;
  el('tabs').innerHTML=[['sum','현황']].concat(S.me?[['mine','내 담당 '+m]]:[]).concat([['open','진행 중 '+o.length],['all','전체 '+S.list.length]]).map(function(t){return '<button class="tab'+(S.tab===t[0]?' on':'')+'" data-t="'+t[0]+'">'+esc(t[1])+'</button>';}).join('');
}
function drawList(){
  if(S.tab==='sum'){drawSum();return;}
  var a=pool();
  el('list').innerHTML=a.length?a.map(function(x){
    var cls=(x.over?'over':x.late?'late':!x.open?'done':'')+(PCQ.matches&&x.key===S.sel?' sel':'');
    var when=x.open?(x.over?'<span class="red">회신 기한 '+esc(x.due)+'</span>':x.next?'<span class="'+(x.late?'amb':'')+'">다음 조치 '+esc(x.next)+'</span>':'<span class="mute">회신 기한 '+esc(x.due||'-')+'</span>'):'<span class="mute">'+esc(x.time.slice(5,10))+' 접수</span>';
    return '<button class="card '+cls+'" data-k="'+esc(x.key)+'">'+stChip(x)+(x.stage&&x.open?' <span class="chip c-done">'+esc(x.stage)+'</span>':'')+
      '<div class="co">'+esc(x.company)+'</div><div class="mt">'+esc([x.product||x.item,x.name&&(x.name+(x.title?' '+x.title:'')),S.tab==='mine'?'':x.team,x.time.slice(5,10)+' 접수'].filter(Boolean).join(' · '))+'</div>'+
      '<div class="ft"><span>'+(x.owner?'👤 '+esc(x.owner):'<span class="red">👤 담당 미지정</span>')+'</span>'+when+'</div></button>';
  }).join(''):'<div class="empty">'+(S.q||S.focus||fcount()?'조건에 맞는 문의가 없습니다<br><br><button class="rf clr" data-clear="1">조건 지우기</button>':S.tab==='mine'?'내가 맡은 미처리 문의가 없습니다':'해당 문의가 없습니다')+'</div>';
  if(S.focus&&a.length)el('list').insertAdjacentHTML('afterbegin','<div class="fn">전체 진행 중 문의 중 「'+esc(FL[S.focus])+'」 '+a.length+'건 <button class="clr" data-clear="1">필터 해제</button></div>');
}
var FL={over:'회신 기한 초과',late:'조치일 지남·오늘',new:'담당 미지정',fresh:'신규',prog:'처리 중',today:'오늘 조치'};
function drawSum(){
  var o=S.list.filter(function(x){return x.open;}), c=function(f){return o.filter(f).length;};
  var T=[['fresh','신규',c(function(x){return x.status==='신규';}),''],['prog','처리 중',c(function(x){return x.status!=='신규';}),''],['over','기한 초과',c(function(x){return x.over;}),'r'],['today','오늘 조치',c(function(x){return x.todo;}),'a'],['late','조치일 지남·오늘',c(function(x){return x.late||x.todo;}),'a'],['new','담당 미지정',c(function(x){return !x.owner;}),'r']];
  var m={};o.forEach(function(x){var k=x.owner||'';var r=m[k]||(m[k]={n:0,over:0,late:0});r.n++;if(x.over)r.over++;if(x.late||x.todo)r.late++;});
  var ks=Object.keys(m).sort(function(a,b){return (a===''?-1:b===''?1:0)||m[b].n-m[a].n;});
  var h='<div class="tiles">'+T.map(function(t){return '<button class="tile '+t[3]+'" data-sf="'+t[0]+'"><b>'+t[2]+'</b><span>'+t[1]+'</span></button>';}).join('')+'</div>';
  h+='<div class="sh">담당자별 진행 중 문의</div>'+(ks.length?'<table class="ot"><tr><th>담당자</th><th>진행 중</th><th>기한 초과</th><th>조치 필요</th></tr>'+ks.map(function(k){var r=m[k];return '<tr data-so="'+esc(k||'__none')+'"><td>'+(k?esc(k):'<span class="red">담당 미지정</span>')+'</td><td>'+r.n+'</td><td'+(r.over?' class="r"':'')+'>'+r.over+'</td><td>'+r.late+'</td></tr>';}).join('')+'</table>':'<div class="empty">진행 중인 문의가 없습니다</div>');
  var w=pool0(function(x){return x.open&&(x.over||x.late||x.todo);}).slice(0,8);
  h+='<div class="sh">먼저 처리할 문의 '+(w.length?'':'(없음)')+'</div>'+w.map(function(x){return '<button class="card '+(x.over?'over':x.late?'late':'')+(PCQ.matches&&x.key===S.sel?' sel':'')+'" data-k="'+esc(x.key)+'">'+stChip(x)+'<div class="co">'+esc(x.company)+'</div><div class="ft"><span>'+(x.owner?'👤 '+esc(x.owner):'<span class="red">👤 담당 미지정</span>')+'</span><span>'+esc(x.over?'회신 기한 '+x.due:x.next?'다음 조치 '+x.next:'')+'</span></div></button>';}).join('');
  el('list').innerHTML=h;
}
function pool0(fn){return S.list.filter(fn).map(function(x,i){return [x,i];}).sort(function(p,q){return rank(p[0])-rank(q[0])||p[1]-q[1];}).map(function(p){return p[0];});}
function fcount(){var n=0;for(var k in S.f)if(S.f[k])n++;return n;}
function uniq(fn,none){var m={},hasNone=false;S.list.forEach(function(x){var v=fn(x);if(!v){hasNone=true;return;}(Array.isArray(v)?v:[v]).forEach(function(t){if(t)m[t]=1;});});var a=Object.keys(m).sort();return {a:a,none:hasNone&&none};}
function drawFilter(){
  var n=fcount(); el('fc').textContent=n?n+'개 적용 중':'조건을 골라 좁혀 보세요'; el('fc').className='fc'+(n?' on':''); el('fx').style.display=n?'':'none';
  var defs=[['owner','담당자',uniq(function(x){return x.owner;},'담당 미지정'),'담당 미지정'],['stage','진행 단계',uniq(function(x){return x.stage;},'단계 없음'),'단계 없음'],
    ['team','담당 팀',uniq(function(x){return String(x.team||'').split(/\s*,\s*/);},false),''],['prod','제품 분류',uniq(function(x){return String(x.product||'').split(/\s*,\s*/);},false),'']];
  el('fpn').innerHTML=defs.map(function(d){var o='<option value="">전체</option>'+(d[2].none?'<option value="__none"'+(S.f[d[0]]==='__none'?' selected':'')+'>'+d[3]+'</option>':'')+d[2].a.map(function(v){return '<option'+(S.f[d[0]]===v?' selected':'')+'>'+esc(v)+'</option>';}).join('');
    return '<div><label>'+d[1]+'</label><select data-fk="'+d[0]+'"'+(S.f[d[0]]?' class="on"':'')+'>'+o+'</select></div>';}).join('');
}
function setTop(){document.documentElement.style.setProperty('--topH',el('top').offsetHeight+'px');}
function top0(){window.scrollTo(0,0);el('lp').scrollTop=0;el('list').scrollTop=0;}
function markSel(){var c=document.querySelectorAll('#list .card');for(var i=0;i<c.length;i++){c[i].classList.toggle('sel',PCQ.matches&&c[i].getAttribute('data-k')===S.sel);}}
function draw(){drawTop();drawFilter();drawList();setTop();}
function find(k){for(var i=0;i<S.list.length;i++)if(S.list[i].key===k)return S.list[i];return null;}
function openDetail(k){
  var x=find(k); if(!x){closeDetail();return;}
  var tel=String(x.phone||'').replace(/[^0-9+]/g,''), mail=/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(x.email)?x.email:'';
  var kv=function(k,v){return v?'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>':'';};
  var tl=x.hist.map(function(h){var tg=[h.owner?'<span class="chip c-done">👤 '+esc(h.owner)+'</span>':'',h.stage?'<span class="chip">'+esc(h.stage)+'</span>':'',h.next?'<span class="chip c-late">다음 '+esc(h.next)+'</span>':'',h.replied?'<span class="chip c-todo">회신 '+esc(h.replied)+'</span>':''].join('');
    return '<div class="ev"><div class="w">'+esc(h.at)+(h.by?' · '+esc(h.by):'')+'</div>'+(tg?'<div class="tg">'+tg+'</div>':'')+(h.memo?'<div class="m">'+esc(h.memo)+'</div>':'')+'</div>';}).join('');
  el('dv').innerHTML='<div class="hd"><button class="back" id="back">← 목록</button><div class="t">'+esc(x.company)+'</div></div>'+
   '<div class="sec"><div>'+stChip(x)+(x.stage?' <span class="chip c-done">'+esc(x.stage)+'</span>':'')+'</div><div class="big" style="margin-top:8px">'+esc(x.company)+'</div>'+
     '<dl class="kv">'+kv('담당',x.owner||'미지정')+kv('담당 팀',x.team)+kv('회신 기한',x.dueFull+(x.over?' (초과)':''))+kv('회신일',x.replied)+kv('다음 조치',x.next+(x.late?' (지남)':''))+kv('최근 메모',x.memo)+'</dl></div>'+
   '<div class="acts"><a class="act'+(tel?'':' off')+'" href="'+(tel?'tel:'+esc(tel):'#')+'"><i>📞</i>전화</a><a class="act'+(mail?'':' off')+'" href="'+(mail?'mailto:'+esc(mail):'#')+'"><i>✉️</i>메일</a><button class="act'+(tel||mail?'':' off')+'" id="cp"><i>📋</i>연락처 복사</button></div>'+
   (S.edit&&x.open?editForm(x):'<div class="note" style="margin:8px 16px 0">'+(S.edit?'종료된 문의는 PC에서 수정해 주세요':'조회 전용 · 입력은 PC 시트 📋 문의 관리 → 문의 상세 열기')+'</div>')+
   '<div class="sec"><h3>고객 정보</h3><dl class="kv">'+kv('고객',x.name+(x.title?' '+x.title:''))+kv('연락처',x.phone)+kv('이메일',x.email)+kv('유형',x.type)+kv('관심 제품',x.item||x.product)+kv('수량·납기',x.qty)+kv('접수',x.time)+'</dl></div>'+
   '<div class="sec"><h3>고객 문의 내용</h3><div class="msg">'+esc(x.message||'(내용 없음)')+'</div></div>'+
   '<div class="sec"><h3>처리 이력 '+x.hist.length+'건 (최신순)</h3>'+(tl?'<div class="tl">'+tl+'</div>':'<div class="mute">이력 없음</div>')+'</div>'+
   '';
  el('dv').className='dv on'; el('dv').scrollTop=0; if(!PCQ.matches)document.body.style.overflow='hidden'; S.sel=k; markSel();
  el('back').onclick=goBack; if(S.edit&&x.open)bindEdit(x);
  el('cp').onclick=function(){copy([x.name+(x.title?' '+x.title:''),x.company,x.phone,x.email].filter(Boolean).join(' / '));};
}
function editForm(x){
  var opts=['<option value="">(단계 없음)</option>'].concat(S.stages.map(function(v){return '<option'+(v===x.stage?' selected':'')+'>'+esc(v)+'</option>';}));
  if(x.stage&&S.stages.indexOf(x.stage)<0)opts.push('<option selected>'+esc(x.stage)+'</option>');
  return '<div class="sec ed" id="ed"><h3>진행 입력 (진행 단계 · 다음 조치일 · 처리 메모)</h3>'+
    '<label for="e-st">진행 단계</label><select id="e-st">'+opts.join('')+'</select>'+
    '<label for="e-nx">다음 조치일</label><input id="e-nx" type="date" value="'+esc(x.nextIso||'')+'">'+
    '<label for="e-mm">새 처리 메모 (비우면 기존 메모 유지)</label><textarea id="e-mm" maxlength="1000" placeholder="통화·방문·견적 진행 내용"></textarea>'+
    '<div class="bt"><button id="e-go" class="pri" type="button">저장</button></div><div id="e-out"></div></div>';
}
function bindEdit(x){
  var out=el('e-out'), go=el('e-go'); if(!go)return;
  var cur=function(){return {stage:el('e-st').value,next:el('e-nx').value||'',memo:el('e-mm').value.trim()};};
  var lock=function(b){['e-st','e-nx','e-mm','e-go'].forEach(function(i){var n=el(i);if(n)n.disabled=b;});};
  go.onclick=function(){
    var v=cur(), ch=[]; if(v.stage!==(x.stage||''))ch.push('진행 단계: '+(x.stage||'(없음)')+' → '+(v.stage||'(없음)')); if(v.next!==(x.nextIso||''))ch.push('다음 조치일: '+(x.nextIso||'(없음)')+' → '+(v.next||'(없음)')); if(v.memo)ch.push('처리 메모 추가: '+(v.memo.length>40?v.memo.slice(0,40)+'…':v.memo));
    if(!ch.length){out.innerHTML='<div class="er">변경한 내용이 없습니다.</div>';return;}
    out.innerHTML='<div class="cf">'+esc('아래 내용으로 저장할까요?\n'+ch.join('\n'))+'</div><div class="bt"><button id="e-no" type="button">취소</button><button id="e-ok" class="pri" type="button">확인·저장</button></div>';
    el('e-no').onclick=function(){out.innerHTML='';};
    el('e-ok').onclick=function(){
      lock(true); el('e-ok').disabled=true; el('e-no').disabled=true; out.insertAdjacentHTML('beforeend','<div class="mute" style="margin-top:8px">저장 중… (몇 초 걸릴 수 있음)</div>');
      google.script.run.withSuccessHandler(function(r){ toast((r&&r.msg)||'저장했습니다'); load(); })
        .withFailureHandler(function(e){ lock(false); out.innerHTML='<div class="er">'+esc((e&&e.message)||'저장하지 못했습니다')+'</div>'; })
        .mobileSave({key:x.key,stage:v.stage,next:v.next,memo:v.memo,was:{stage:x.stage||'',next:x.nextIso||'',memo:x.memo||''}});
    };
  };
}
function closeDetail(){S.sel='';document.body.style.overflow='';if(PCQ.matches){el('dv').innerHTML='<div class="empty">왼쪽 목록에서 문의를 선택하세요</div>';el('dv').className='dv on';}else el('dv').className='dv';markSel();}
// 화면 이동: Apps Script 웹 앱은 iframe 안이라 google.script.history 사용(주소창·휴대폰 뒤로가기 연동). 없으면(로컬 확인) location.hash
var GH=(window.google&&google.script&&google.script.history)||null, depth=0;
function route(h){var m=/^k=(.+)$/.exec(h||''); if(m)openDetail(decodeURIComponent(m[1])); else closeDetail();}
function go(k){if(GH&&PCQ.matches&&depth>0){GH.replace({k:k},null,'k='+encodeURIComponent(k));openDetail(k);}else if(GH){GH.push({k:k},null,'k='+encodeURIComponent(k));depth++;openDetail(k);}else location.hash='k='+encodeURIComponent(k);}
function goBack(){if(!GH){history.back();return;} if(depth>1){history.back();return;} closeDetail(); if(depth>0)history.back(); else GH.replace(null,null,'');}
function routeNow(){if(GH&&google.script.url)google.script.url.getLocation(function(l){route(l.hash);}); else route(location.hash.slice(1));}
if(GH)GH.setChangeHandler(function(e){depth=Math.max(0,depth-1);route(e.location&&e.location.hash);}); else window.addEventListener('hashchange',function(){route(location.hash.slice(1));});
function copy(t){var ok=function(){toast('연락처를 복사했습니다');};
  try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(ok,function(){fb(t,ok);});return;}}catch(e){} fb(t,ok);}
function fb(t,ok){var a=document.createElement('textarea');a.value=t;a.style.position='fixed';a.style.opacity='0';document.body.appendChild(a);a.select();try{document.execCommand('copy');ok();}catch(e){toast('복사하지 못했습니다');}document.body.removeChild(a);}
function load(){
  el('at').textContent='불러오는 중…'; el('rf').disabled=true; el('rf').textContent='불러오는 중…';
  google.script.run.withSuccessHandler(function(r){ S.list=r.list||[]; S.me=r.me||''; S.edit=!!r.edit; S.stages=r.stages||[]; if(S.tab==='open'&&S.me&&!load.done&&S.list.some(function(x){return mine(x)&&x.open;}))S.tab='mine'; load.done=true;
      el('at').textContent=r.at+' 기준'+(S.me?' · '+S.me:''); el('rf').disabled=false; el('rf').textContent='새로고침'; el('bar').style.display=''; draw(); routeNow(); })
    .withFailureHandler(function(e){ el('rf').disabled=false; el('rf').textContent='새로고침'; el('at').textContent='불러오지 못함'; el('bar').style.display='none'; el('list').innerHTML='<div class="empty">'+esc((e&&e.message)||'오류')+'<br><br><button class="clr" data-reload="1">다시 불러오기</button></div>'; })
    .mobileData();
}
el('sum').onclick=function(e){var b=e.target.closest('button');if(!b)return;var f=b.getAttribute('data-f');S.focus=S.focus===f?'':f;if(S.focus)S.tab='open';draw();top0();};
el('tabs').onclick=function(e){var b=e.target.closest('.tab');if(!b)return;S.tab=b.getAttribute('data-t');S.focus='';draw();top0();};
el('q').oninput=function(){S.q=this.value.trim().toLowerCase();drawList();};
el('sb').onclick=function(){var r=el('qrow');if(r.style.display==='none'){r.style.display='';el('q').focus();el('sb').textContent='✕ 검색 닫기';}else{r.style.display='none';el('q').value='';S.q='';el('sb').textContent='🔍 검색';drawList();}setTop();};
el('fx').onclick=function(){S.f={owner:'',stage:'',team:'',prod:''};draw();};
el('fpn').onchange=function(e){var k=e.target.getAttribute('data-fk');if(!k)return;S.f[k]=e.target.value;if(S.tab==='mine'&&k==='owner')S.tab='open';draw();};
el('list').onclick=function(e){if(e.target.closest('[data-clear]')){S.q='';S.focus='';S.f={owner:'',stage:'',team:'',prod:''};el('q').value='';draw();return;}if(e.target.closest('[data-reload]')){load();return;}var sf=e.target.closest('[data-sf]');if(sf){S.focus=sf.getAttribute('data-sf');S.tab='open';draw();top0();return;}var so=e.target.closest('[data-so]');if(so){S.f.owner=so.getAttribute('data-so');S.focus='';S.tab='open';draw();top0();return;}var c=e.target.closest('.card');if(c)go(c.getAttribute('data-k'));};
el('rf').onclick=load;
window.addEventListener('resize',setTop);
if(PCQ.addEventListener)PCQ.addEventListener('change',function(){setTop();routeNow();drawList();});
load();
</script></body></html>
`;
