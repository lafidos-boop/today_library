// 열람실 하나의 표지/ISBN을 카카오 책 API로 채운다.
//
//   사용법: DOTENV_CONFIG_PATH=.env.local node scratch/enrich_covers_room.mjs <열람실> [--dry]
//   예:     DOTENV_CONFIG_PATH=.env.local node scratch/enrich_covers_room.mjs 새벽도서관 --dry
//
// 앱의 "표지 자동채우기" 버튼 대신 이걸 쓴다. 버튼은 4개 열람실을 한 번에 돌아
// vercel.json의 maxDuration 30초를 넘겨 타임아웃되고, 시트 쓰기가 열람실 루프를
// 끝낸 뒤에야 일어나므로 중간에 끊기면 아무것도 저장되지 않는다.
//
// 매칭은 일부러 깐깐하게: 제목만 스치듯 닮은 결과를 받으면 엉뚱한 책 표지가 붙는데,
// 그건 빈 칸보다 나쁘다. 제목 일치 + (저자 또는 출판사 일치)를 요구하고,
// 근거가 약하면 비워 둔다. 권수 표기가 있으면 찾은 책에도 같은 권수가 있어야 한다.
import fs from 'fs';
import path from 'path';
import { google } from 'googleapis';
import 'dotenv/config';

const SHEET_ID = '1qwBAJZ70BO8jniAsw-6VBOscr_sm5m6mL1WBC8wnVZA';
const ROOMS = ['새벽도서관', '별빛책방', '2호집지하', '2호집301호', '오늘제주'];
const DRY = process.argv.includes('--dry');
const ROOM = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!ROOM || !ROOMS.includes(ROOM)) {
  console.error(`열람실을 지정하세요: ${ROOMS.join(' | ')}`);
  process.exit(1);
}
const kakaoKey = process.env.VITE_KAKAO_API_KEY || process.env.KAKAO_API_KEY;
if (!kakaoKey) throw new Error('KAKAO 키 없음 (.env.local)');

const auth = new google.auth.GoogleAuth({
  keyFile: path.resolve('secrets/sheets-key.json'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });
const colLetter = (i) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));

// "제목 : 부제 = 원제" → "제목", 뒤에 붙은 (원제) 제거
function cleanTitle(t) {
  let s = String(t || '').split(/[:=]/)[0];
  s = s.replace(/\([^)]*\)\s*$/, '');      // 끝에 붙은 (Braiding Sweetgrass) 류
  s = s.replace(/\[[^\]]*\]/g, '');
  return s.trim();
}
const norm = (s) => String(s || '').toLowerCase().replace(/[\s·ㆍ・,.!?"'"'`~\-–—_\/\\|:=()[\]]/g, '');
// 카카오 isbn 필드는 " 9791160945980"처럼 앞에 공백이 오는 경우가 있어 split(' ')[0]이 빈 문자열을 낸다.
function pickIsbn(raw) {
  const parts = String(raw || '').split(/\s+/).filter(Boolean);
  return parts.find((p) => /^97[89]\d{10}$/.test(p)) || parts.find((p) => p.length === 13) || parts[0] || '';
}

async function searchKakao(query, target = 'title') {
  await new Promise((r) => setTimeout(r, 220));
  const url = `https://dapi.kakao.com/v3/search/book?target=${target}&query=${encodeURIComponent(query)}&size=10`;
  const resp = await fetch(url, { headers: { Authorization: `KakaoAK ${kakaoKey}` } });
  if (!resp.ok) { console.warn(`  카카오 ${resp.status}: ${query}`); return []; }
  const data = await resp.json();
  return data.documents || [];
}

// 권·호 표시. cleanTitle이 콜론 뒤를 잘라내므로 이 검사가 없으면
// "Diary of a Wimpy Kid: The Third Wheel"에 1권 표지가 붙는다.
function volumeMarks(fullTitle) {
  const t = String(fullTitle || '');
  const marks = [];
  const bookN = t.match(/\bbook\s*(\d+)/i);      if (bookN) marks.push(`book${bookN[1]}`);
  const tailN = t.match(/(\d+)\s*(?:권)?\s*$/);   if (tailN) marks.push(tailN[1]);
  const kor = t.match(/\(\s*([상중하])\s*\)/);    if (kor) marks.push(kor[1]);
  const ord = t.match(/\b(first|second|third|fourth|fifth|sixth|seventh)\b/i);
  if (ord) marks.push(ord[1].toLowerCase());
  return marks;
}

// 근거 판정: 제목이 맞고, 저자나 출판사 중 하나라도 맞아야 채택.
// 저자·출판사가 둘 다 비어 있는 책은 제목이 충분히 길고 거의 같을 때만 채택.
function judge(doc, book) {
  const q = norm(cleanTitle(book.title));
  const dt = norm(doc.title);
  if (!q || !dt) return null;
  const titleHit = dt === q || (q.length >= 5 && (dt.includes(q) || q.includes(dt)));
  if (!titleHit) return null;

  const marks = volumeMarks(book.title);
  if (marks.length && !marks.every((m) => dt.includes(norm(m)))) return null;

  const sheetAuthor = norm(book.author);
  const docAuthors = norm((doc.authors || []).join(''));
  const authorHit = !!sheetAuthor && !!docAuthors && (() => {
    if (docAuthors.includes(sheetAuthor) || sheetAuthor.includes(docAuthors)) return true;
    // 한글 저자명(2~4자)·영문 성씨 단위로 겹치는지
    const toks = String(book.author).split(/[;,×·\/]|\s옮김|\s지음|\s글|\s그림/).map((x) => norm(x)).filter((x) => x.length >= 2);
    return toks.some((t) => docAuthors.includes(t));
  })();

  const sheetPub = norm(book.publisher);
  const docPub = norm(doc.publisher);
  const pubHit = !!sheetPub && !!docPub && (docPub.includes(sheetPub) || sheetPub.includes(docPub));

  if (authorHit || pubHit) return { why: [authorHit && '저자', pubHit && '출판사'].filter(Boolean).join('+') };
  if (!sheetAuthor && !sheetPub && dt === q && q.length >= 6) return { why: '제목완전일치(저자·출판사 없음)' };
  return null;
}

// ---- 시트 읽기 ----
const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${ROOM}!A1:Z` });
const rows = r.data.values || [];
const h = rows[0].map(String);
const I = (k) => h.indexOf(k);
const coverIdx = I('표지'), isbnIdx = I('ISBN');
if (coverIdx === -1 || isbnIdx === -1) throw new Error('표지/ISBN 열 없음');

const books = rows.slice(1).map((row, i) => ({
  sheetRow: i + 2,
  code: String(row[I('도서코드')] || '').trim(),
  title: String(row[I('제목')] || '').trim(),
  author: String(row[I('저자')] || '').trim(),
  publisher: String(row[I('출판사')] || '').trim(),
  cover: String(row[coverIdx] || '').trim(),
  isbn: String(row[isbnIdx] || '').trim(),
})).filter((b) => b.title);

const todo = books.filter((b) => !b.cover || b.cover.includes('picsum.photos'));
console.log(`${ROOM}: ${books.length}권, 표지 채울 대상 ${todo.length}권`);

const updates = [];
const hit = [], miss = [];
for (const b of todo) {
  const cleaned = cleanTitle(b.title);
  let docs = await searchKakao(cleaned);
  let best = null;
  for (const d of docs) { const j = judge(d, b); if (j && d.thumbnail) { best = { d, ...j }; break; } }

  // 제목 검색이 비면 제목+저자로 전체검색 한 번 더
  if (!best && b.author) {
    const firstAuthor = String(b.author).split(/[;,×·\/]/)[0].replace(/\s(옮김|지음|글|그림).*$/, '').trim();
    if (firstAuthor) {
      docs = await searchKakao(`${cleaned} ${firstAuthor}`, 'person');
      for (const d of docs) { const j = judge(d, b); if (j && d.thumbnail) { best = { d, ...j }; break; } }
    }
  }

  if (!best) { miss.push(b); continue; }
  const isbn = pickIsbn(best.d.isbn);
  updates.push({ range: `${ROOM}!${colLetter(coverIdx)}${b.sheetRow}`, values: [[best.d.thumbnail]] });
  if (isbn && !b.isbn) updates.push({ range: `${ROOM}!${colLetter(isbnIdx)}${b.sheetRow}`, values: [[isbn]] });
  hit.push({ ...b, matched: best.d.title, matchedAuthor: (best.d.authors || []).join(','), matchedPub: best.d.publisher, isbn, why: best.why });
}

console.log(`\n채택 ${hit.length}권 / 미발견 ${miss.length}권`);
const resultPath = `scratch/표지결과-${ROOM}.json`;
fs.writeFileSync(resultPath, JSON.stringify({ 채택: hit, 미발견: miss }, null, 2), 'utf-8');
console.log(`결과 파일: ${resultPath}`);

console.log('\n--- 채택 샘플 20건 ---');
hit.slice(0, 20).forEach((x) => console.log(`[${x.why}] "${x.title.slice(0, 34)}" → "${x.matched.slice(0, 34)}" / ${x.matchedPub}`));
console.log('\n--- 미발견 20건 ---');
miss.slice(0, 20).forEach((x) => console.log(`${x.code} ${x.title.slice(0, 48)} | ${x.author || '-'} | ${x.publisher || '-'}`));

if (DRY) { console.log('\n(--dry: 시트 미변경)'); process.exit(0); }
if (updates.length) {
  for (let i = 0; i < updates.length; i += 200) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: { valueInputOption: 'RAW', data: updates.slice(i, i + 200) },
    });
  }
  console.log(`\n셀 ${updates.length}건 업데이트 완료`);
}
