// 2호집지하: enrich-covers에서 못 찾은 책들을 제목 정제 후 재검색
import { google } from 'googleapis';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs/promises';
import 'dotenv/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHEET_ID = '1qwBAJZ70BO8jniAsw-6VBOscr_sm5m6mL1WBC8wnVZA';
const ROOM = '2호집지하';
const kakaoKey = process.env.VITE_KAKAO_API_KEY || process.env.KAKAO_API_KEY;

const auth = new google.auth.GoogleAuth({
  keyFile: path.resolve(__dirname, '..', 'secrets', 'sheets-key.json'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

function colLetter(idx) {
  if (idx < 26) return String.fromCharCode(65 + idx);
  return String.fromCharCode(64 + Math.floor(idx / 26)) + String.fromCharCode(65 + (idx % 26));
}

// "제목 : 부제 = 원제 / 저자" 같은 서지 표기에서 핵심 제목만 추출
function cleanTitle(title) {
  return title.split(/[:=/]/)[0].replace(/\[.*?\]/g, '').trim();
}

async function main() {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: ROOM });
  const [header, ...rows] = res.data.values;
  const titleIdx = header.indexOf('제목');
  const authorIdx = header.indexOf('저자');
  const coverIdx = header.indexOf('표지');
  const isbnIdx = header.indexOf('ISBN');

  const updates = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const title = (row[titleIdx] || '').trim();
    const author = (row[authorIdx] || '').trim();
    const cover = (row[coverIdx] || '').trim();
    if (!title || (cover && !cover.includes('picsum.photos'))) continue;

    const cleaned = cleanTitle(title);
    await new Promise(r => setTimeout(r, 200));
    const resp = await fetch(
      `https://dapi.kakao.com/v3/search/book?target=title&query=${encodeURIComponent(cleaned)}&size=3`,
      { headers: { Authorization: `KakaoAK ${kakaoKey}` } },
    );
    const data = await resp.json();
    const doc = data.documents?.[0];
    if (!doc?.thumbnail) {
      console.log(`미발견: "${title}" (정제: "${cleaned}")`);
      continue;
    }
    const sheetRow = i + 2;
    updates.push({ range: `${ROOM}!${colLetter(coverIdx)}${sheetRow}`, values: [[doc.thumbnail]] });
    if (isbnIdx >= 0 && !row[isbnIdx]) {
      const isbn = doc.isbn?.split(' ')[0] || '';
      if (isbn) updates.push({ range: `${ROOM}!${colLetter(isbnIdx)}${sheetRow}`, values: [[isbn]] });
    }
    console.log(`발견: "${title}" -> "${cleaned}" (매칭: ${doc.title})`);
  }

  if (updates.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: { valueInputOption: 'RAW', data: updates },
    });
    console.log(`${updates.length}건 셀 업데이트 완료`);
  } else {
    console.log('업데이트할 항목 없음');
  }
}

main().catch(e => { console.error(e); process.exit(1); });
