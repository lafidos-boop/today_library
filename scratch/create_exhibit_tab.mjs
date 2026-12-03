// '전시' 탭을 만든다 (이미 있으면 머리글만 확인하고 끝낸다).
//   사용법: DOTENV_CONFIG_PATH=.env.local node scratch/create_exhibit_tab.mjs
import path from 'path';
import { google } from 'googleapis';

const SHEET_ID = '1qwBAJZ70BO8jniAsw-6VBOscr_sm5m6mL1WBC8wnVZA';
const TAB = '전시';
const HEADERS = ['도서코드', '제목', '전시명', '시작일', '종료일', '자리', '비고'];

const auth = new google.auth.GoogleAuth({
  keyFile: path.resolve('secrets/sheets-key.json'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
const existing = meta.data.sheets.map((s) => s.properties.title);
console.log('현재 탭:', existing.join(', '));

if (existing.includes(TAB)) {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${TAB}!A1:Z1` });
  console.log(`'${TAB}' 탭이 이미 있습니다. 머리글:`, (r.data.values?.[0] || []).join(' | '));
  process.exit(0);
}

await sheets.spreadsheets.batchUpdate({
  spreadsheetId: SHEET_ID,
  requestBody: {
    requests: [{ addSheet: { properties: { title: TAB, gridProperties: { rowCount: 200, columnCount: HEADERS.length } } } }],
  },
});
await sheets.spreadsheets.values.update({
  spreadsheetId: SHEET_ID,
  range: `${TAB}!A1`,
  valueInputOption: 'RAW',
  requestBody: { values: [HEADERS] },
});
// 머리글 행 굳히기 + 굵게
const after = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
const sheetId = after.data.sheets.find((s) => s.properties.title === TAB).properties.sheetId;
await sheets.spreadsheets.batchUpdate({
  spreadsheetId: SHEET_ID,
  requestBody: {
    requests: [
      { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: 'userEnteredFormat.textFormat.bold',
        },
      },
    ],
  },
});
console.log(`'${TAB}' 탭 생성 완료 — ${HEADERS.join(' | ')}`);
