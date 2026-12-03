// 오늘책방 백엔드 — Vercel Serverless Function + 로컬 개발 양쪽에서 모두 동작.
//
// 이전에는 server.ts, sheetsDb.ts가 root에 분리되어 있었으나,
// Vercel의 ESM 컴파일러가 .js 확장자를 stripping해 import 모듈을 못 찾는 이슈가 있어
// 모든 코드를 이 한 파일에 inline 통합.
//
// - 로컬:  `npx tsx api/index.ts`  → app.listen(3001)
// - Vercel: 자동으로 default export된 app을 사용 (listen 호출 안 함)

import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { google } from 'googleapis';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3001;
// __dirname은 /api 폴더 → ISBN 캐시는 ../data/isbn_cache.json
const ISBN_CACHE_PATH = path.join(__dirname, '..', 'data', 'isbn_cache.json');
const AVATARS_DIR = path.join(__dirname, '..', 'data', 'avatars');

app.use(express.json({ limit: '50mb' }));

// =============================================================================
// 인증 — 로그인 시 JWT 발급, 이후 요청은 Authorization: Bearer <token> 헤더로 검증
// =============================================================================
// 필수 환경변수 — 없으면 기동 자체를 중단한다(fail-closed).
// 이전에는 JWT_SECRET이 없을 때 경고 로그만 남기고 하드코딩된 임시 키로 폴백했는데,
// 이 저장소는 공개되어 있어 그 임시 키를 누구나 읽을 수 있다. 즉 환경변수 설정을 빠뜨리면
// 아무도 모르는 사이에 누구나 관리자 토큰을 위조할 수 있는 상태로 정상 동작해 버린다.
// 조용히 안전하지 않게 도는 것보다 시끄럽게 죽는 편이 낫다.
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} 환경변수가 설정되지 않았습니다. ` +
      `로컬은 .env.local에, 배포는 Vercel > 프로젝트 > Settings > Environment Variables에 설정하세요.`
    );
  }
  return value;
}

const JWT_SECRET = requireEnv('JWT_SECRET');
const JWT_EXPIRES_IN = '7d';

interface AuthPayload { id: string; name: string; level: string; }

function signToken(user: any): string {
  return jwt.sign({ id: String(user.id), name: user.name, level: user.level }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: '로그인이 필요합니다.' });
  try {
    (req as any).authUser = jwt.verify(token, JWT_SECRET) as AuthPayload;
    next();
  } catch {
    return res.status(401).json({ error: '인증이 만료되었거나 유효하지 않습니다. 다시 로그인해 주세요.' });
  }
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  requireAuth(req, res, () => {
    if ((req as any).authUser?.level !== '관리자') {
      return res.status(403).json({ error: '관리자 권한이 필요합니다.' });
    }
    next();
  });
}

// =============================================================================
// sheetsDb — Google Sheets를 DB처럼 사용하는 추상화 레이어
// =============================================================================
const SHEET_ID = '1qwBAJZ70BO8jniAsw-6VBOscr_sm5m6mL1WBC8wnVZA';
const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

function buildAuth() {
  // 1) Vercel/프로덕션: 환경변수에서 자격증명 JSON 로드
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    return new google.auth.GoogleAuth({ credentials, scopes: SCOPES });
  }
  // 2) 로컬 개발: 키 파일
  const keyFile = path.resolve(__dirname, '..', 'secrets', 'sheets-key.json');
  return new google.auth.GoogleAuth({ keyFile, scopes: SCOPES });
}

const auth = buildAuth();
const sheets = google.sheets({ version: 'v4', auth });

const headerCache: Record<string, string[]> = {};
const sheetGidCache: Record<string, number> = {};

const NUMBER_COLS: Record<string, Set<string>> = {
  users: new Set(['loans']),
  applications: new Set(['id']),
  loans: new Set(['id', 'progress', 'dDay']),
  activities: new Set(),
};

const FORMULA_COLS: Record<string, Set<string>> = {
  loans: new Set(['dDay', '상태']),
};

async function getHeaders(tab: string): Promise<string[]> {
  if (headerCache[tab]) return headerCache[tab];
  const r = await sheets.spreadsheets.values.get({
    spreadsheetId: SHEET_ID,
    range: `${tab}!A1:Z1`,
  });
  headerCache[tab] = (r.data.values?.[0] || []).map(String);
  return headerCache[tab];
}

async function getSheetGid(tab: string): Promise<number> {
  if (sheetGidCache[tab] !== undefined) return sheetGidCache[tab];
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  for (const s of meta.data.sheets || []) {
    if (s.properties?.title) sheetGidCache[s.properties.title] = s.properties.sheetId!;
  }
  if (sheetGidCache[tab] === undefined) throw new Error(`탭 없음: ${tab}`);
  return sheetGidCache[tab];
}

function rowToObject(row: any[], headers: string[], numberCols: Set<string>): any {
  const obj: any = {};
  for (let i = 0; i < headers.length; i++) {
    const raw = row[i];
    const h = headers[i];
    if (raw === undefined || raw === '') {
      obj[h] = numberCols.has(h) ? null : '';
    } else if (numberCols.has(h)) {
      const n = Number(raw);
      obj[h] = isNaN(n) ? raw : n;
    } else {
      obj[h] = String(raw);
    }
  }
  return obj;
}

function objectToRow(obj: any, headers: string[]): string[] {
  return headers.map((h) => {
    const v = obj[h];
    if (v === undefined || v === null) return '';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  });
}

const sheetsDb = {
  async listAll(tab: string): Promise<any[]> {
    const r = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: `${tab}!A1:Z`,
    });
    const rows = r.data.values || [];
    if (rows.length === 0) return [];
    const headers = rows[0].map(String);
    headerCache[tab] = headers;
    if (rows.length < 2) return [];
    const numberCols = NUMBER_COLS[tab] || new Set<string>();
    return rows.slice(1).map((r) => rowToObject(r, headers, numberCols));
  },

  async append(tab: string, obj: any): Promise<void> {
    const headers = await getHeaders(tab);
    const formulaCols = FORMULA_COLS[tab] || new Set<string>();
    let lastDataColIdx = -1;
    for (let i = 0; i < headers.length; i++) {
      if (!formulaCols.has(headers[i])) lastDataColIdx = i;
    }
    const cutHeaders = headers.slice(0, lastDataColIdx + 1);
    const row = objectToRow(obj, cutHeaders);
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID,
      range: `${tab}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [row] },
    });
  },

  async updateById(tab: string, id: string | number, patch: any): Promise<void> {
    const all = await this.listAll(tab);
    const idx = all.findIndex((o) => String(o.id) === String(id));
    if (idx === -1) throw new Error(`${tab}: id=${id} 없음`);
    const headers = await getHeaders(tab);
    const merged = { ...all[idx], ...patch };
    const row = objectToRow(merged, headers);
    const sheetRow = idx + 2;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID,
      range: `${tab}!A${sheetRow}`,
      valueInputOption: 'RAW',
      requestBody: { values: [row] },
    });
  },

  async deleteById(tab: string, id: string | number): Promise<void> {
    const all = await this.listAll(tab);
    const idx = all.findIndex((o) => String(o.id) === String(id));
    if (idx === -1) throw new Error(`${tab}: id=${id} 없음`);
    const gid = await getSheetGid(tab);
    const startIndex = idx + 1;
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        requests: [
          {
            deleteDimension: {
              range: { sheetId: gid, dimension: 'ROWS', startIndex, endIndex: startIndex + 1 },
            },
          },
        ],
      },
    });
  },

  async findById(tab: string, id: string | number): Promise<any | null> {
    const all = await this.listAll(tab);
    return all.find((o) => String(o.id) === String(id)) || null;
  },

  // dataRowIndex: 데이터 행 기준 0-based (0 = 헤더 바로 다음)
  async insertAt(tab: string, obj: any, dataRowIndex: number): Promise<void> {
    const headers = await getHeaders(tab);
    const row = objectToRow(obj, headers);
    const gid = await getSheetGid(tab);
    const sheetRowIndex = dataRowIndex + 1; // 0-based 시트 인덱스 (헤더=0)
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        requests: [{
          insertDimension: {
            range: { sheetId: gid, dimension: 'ROWS', startIndex: sheetRowIndex, endIndex: sheetRowIndex + 1 },
            inheritFromBefore: false,
          },
        }],
      },
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID,
      range: `${tab}!A${sheetRowIndex + 1}`,
      valueInputOption: 'RAW',
      requestBody: { values: [row] },
    });
  },
};

// =============================================================================
// 헬퍼 함수들
// =============================================================================
app.get('/api/avatars/:filename', async (req, res) => {
  try {
    const safeName = path.basename(req.params.filename);
    const filePath = path.join(AVATARS_DIR, safeName);
    await fs.access(filePath);
    res.sendFile(filePath);
  } catch {
    res.status(404).json({ error: 'avatar not found' });
  }
});

const TARGET_SHEETS = ['새벽도서관', '별빛책방', '2호집지하', '2호집301호', '오늘제주'];
// 도서코드 접두어 — 각 탭에 이미 쌓여 있는 실제 코드 체계를 따라야 한다.
// 2호집301호는 J-00001~J-00789가 쓰이고 있는데 여기서 'W'로 잡으면
// 기존 최대 번호를 못 찾아 새 도서가 W-00001부터 따로 매겨진다.
const SHEET_PREFIX: { [key: string]: string } = { '새벽도서관': 'X', '별빛책방': 'Y', '2호집지하': 'Z', '2호집301호': 'J', '오늘제주': 'T' };

// =============================================================================
// 전시 (2호집지하 이벤트 공간)
// =============================================================================
// 2호집지하는 책이 상주하지 않는 이벤트 공간이다. 다른 서가의 책을 기간 동안만
// 가져다 놓는데, 이때 PATCH /api/books/:id의 열람실 이동을 쓰면 안 된다.
// 그 경로는 도서코드를 새로 발급하고(X-00123 → Z-00001) 원래 서가·행·열을
// 어디에도 남기지 않아서, 전시가 끝나면 되돌릴 근거가 사라진다.
// 그래서 원본 행은 그대로 두고 '전시' 탭으로 기간 동안만 위치를 덮어쓴다.
// 종료일이 지나면 저절로 원위치로 돌아가므로 복귀 작업이 없고, 도서코드도 안 바뀐다.
const EXHIBIT_SHEET = '전시';
const EXHIBIT_ROOM = '2호집지하';

// Vercel은 UTC로 돌아간다. new Date().toISOString()을 그대로 쓰면 종료일이
// 한국 시간 오전 9시에 넘어가므로 KST 기준 날짜를 직접 만든다.
function todayKST(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// 운영자가 시트에 직접 입력하는 값이라 표기가 흔들린다.
// 2026-12-10 / 2026.12.10 / 2026/12/10 / 26-12-10 을 모두 받는다.
function normalizeDate(raw: any): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{2}|\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})$/);
  if (!m) return '';
  const y = m[1].length === 2 ? `20${m[1]}` : m[1];
  return `${y}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

type ExhibitRow = { code: string; title: string; name: string; start: string; end: string; spot: string; note: string };

async function readExhibitRows(): Promise<ExhibitRow[]> {
  let rows: any[];
  try { rows = await sheetsDb.listAll(EXHIBIT_SHEET); }
  catch { return []; } // 탭이 없으면 전시 없음으로 본다
  return rows
    .map((r) => ({
      code: String(r['도서코드'] || '').trim().toUpperCase(),
      title: String(r['제목'] || '').trim(),
      name: String(r['전시명'] || '').trim(),
      start: normalizeDate(r['시작일']),
      end: normalizeDate(r['종료일']),
      spot: String(r['자리'] || '').trim(),
      note: String(r['비고'] || '').trim(),
    }))
    .filter((e) => e.code && e.code !== '도서코드');
}

// 시작일·종료일 모두 포함한다(종료일 당일까지 전시 중).
// 시작일이 비면 '이미 시작', 종료일이 비면 '지울 때까지'로 본다.
function isExhibitActive(e: ExhibitRow, today: string): boolean {
  if (e.start && today < e.start) return false;
  if (e.end && today > e.end) return false;
  return true;
}

// 원본은 손대지 않고 보여지는 location만 바꿔 끼운다.
// location은 '지금 어디 있나', exhibit.home은 '평소 어디 있나'.
function applyExhibits(books: any[], rows: ExhibitRow[], today: string): number {
  const active = new Map<string, ExhibitRow>();
  for (const e of rows) {
    if (isExhibitActive(e, today) && !active.has(e.code)) active.set(e.code, e);
  }
  if (active.size === 0) return 0;

  let applied = 0;
  for (const b of books) {
    const e = active.get(String(b.id).toUpperCase());
    if (!e) continue;
    b.exhibit = {
      name: e.name || '전시',
      start: e.start || undefined,
      end: e.end || undefined,
      note: e.note || undefined,
      home: { ...b.location },
    };
    b.location = { shelf: e.spot || '전시', row: '-', col: '-', room: EXHIBIT_ROOM };
    applied++;
  }
  if (applied < active.size) {
    const ids = new Set(books.map((b) => String(b.id).toUpperCase()));
    console.warn(`전시 탭에 있지만 장서에 없는 도서코드: ${[...active.keys()].filter((c) => !ids.has(c)).join(', ')}`);
  }
  return applied;
}

async function logActivity(activity: { type: string; user?: string; book?: string; action?: string }) {
  try {
    await sheetsDb.append('activities', {
      time: new Date().toISOString(),
      type: activity.type,
      user: activity.user || '',
      book: activity.book || '',
      action: activity.action || '',
    });
  } catch (error) {
    console.error('Log error:', error);
  }
}

let cachedBooks: any[] = [];
let isSyncing = false;
let lastSyncAt = 0;
const SYNC_COOLDOWN_MS = 5 * 60 * 1000;

async function loadIsbnCache(): Promise<{ [key: string]: { isbn: string; cover?: string } }> {
  try {
    const data = await fs.readFile(ISBN_CACHE_PATH, 'utf-8');
    return JSON.parse(data);
  } catch {
    return {};
  }
}

const isbnKey = (title: string, author: string) => `${title.trim()}|${author.trim()}`;

async function fetchBooksFromGoogleSheet() {
  if (isSyncing) return cachedBooks;
  isSyncing = true;
  try {
    console.log('--- Google Sheets Sync Started (via Sheets API) ---');
    const isbnCache = await loadIsbnCache();
    console.log(`ISBN cache entries: ${Object.keys(isbnCache).length}`);

    let allBooks: any[] = [];
    let overallStats: { [key: string]: number } = {};

    for (const sheetName of TARGET_SHEETS) {
      let rows: any[];
      try { rows = await sheetsDb.listAll(sheetName); }
      catch (e) { console.warn(`탭 "${sheetName}" 읽기 실패:`, (e as Error).message); continue; }
      console.log(`Sheet "${sheetName}": ${rows.length} rows`);

      const prefix = SHEET_PREFIX[sheetName] || sheetName.substring(0, 1);
      let maxCodeNum = 0;
      for (const r of rows) {
        const m = String(r['도서코드'] || '').match(new RegExp(`^${prefix}-?(\\d+)$`));
        if (m) maxCodeNum = Math.max(maxCodeNum, parseInt(m[1], 10));
      }
      let nextCodeNum = maxCodeNum + 1;

      let sheetBooks: any[] = [];
      let autoFilledCodes = 0;
      let isbnHits = 0;

      for (const r of rows) {
        const title = String(r['제목'] || '').trim();
        let code = String(r['도서코드'] || '').trim();
        const author = String(r['저자'] || '').trim();
        const shelf = String(r['서가'] || '-').trim();

        if (!title && !code) continue;
        if (title === '제목' || code === '도서코드') continue;

        if (!code && title) {
          code = `${prefix}-${String(nextCodeNum).padStart(5, '0')}`;
          nextCodeNum++;
          autoFilledCodes++;
        }

        let isbn = String(r['ISBN'] || '').trim();
        let cover = String(r['표지'] || '').trim();
        if (!isbn || !cover) {
          const cached = isbnCache[isbnKey(title, author)];
          if (cached) {
            if (!isbn && cached.isbn) { isbn = cached.isbn; isbnHits++; }
            if (!cover && cached.cover) cover = cached.cover;
          }
        }
        if (!cover) cover = `https://picsum.photos/seed/${encodeURIComponent(title || Math.random())}/400/600`;

        sheetBooks.push({
          id: code, isbn,
          title: title || '제목 없음',
          author: author || '저자 미상',
          publisher: String(r['출판사'] || '출판사 미상').trim(),
          genre: String(r['장르'] || '일반').trim(),
          cover,
          addedAt: String(r['등록일'] || '').trim() || undefined,
          location: {
            shelf,
            row: String(r['행'] || '-').trim(),
            col: String(r['열'] || '-').trim(),
            room: sheetName,
          },
          status: 'available',
        });
        overallStats[shelf] = (overallStats[shelf] || 0) + 1;
      }
      console.log(`Sheet "${sheetName}": Mapped ${sheetBooks.length} books. Auto-filled: ${autoFilledCodes}. ISBN cache: ${isbnHits}.`);
      allBooks = allBooks.concat(sheetBooks);
    }
    console.log('Overall Shelf Statistics:', overallStats);
    console.log(`Total books synchronized: ${allBooks.length}`);

    // 전시 덮어쓰기는 장서를 다 읽은 뒤에 한다. 전시 탭이 없거나 비어 있으면 아무 일도 안 일어난다.
    const today = todayKST();
    const applied = applyExhibits(allBooks, await readExhibitRows(), today);
    if (applied > 0) console.log(`전시 적용: ${applied}권 (기준일 ${today} KST)`);

    if (allBooks.length > 0) cachedBooks = allBooks;
    lastSyncAt = Date.now();
    return allBooks;
  } catch (error) {
    console.error('Google Sheets sync error:', error);
    return cachedBooks;
  } finally {
    isSyncing = false;
  }
}

// 초기 동기화는 로컬에서만 실행 (Vercel은 cold start마다 자동)
if (!process.env.VERCEL) fetchBooksFromGoogleSheet();

function parseLoanDateMMDD(mmdd: string): Date | null {
  if (!mmdd) return null;
  const [mStr, dStr] = String(mmdd).split('.');
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  if (isNaN(m) || isNaN(d)) return null;
  const now = new Date();
  const candidate = new Date(now.getFullYear(), m - 1, d);
  const diffMonths = (candidate.getTime() - now.getTime()) / (30 * 24 * 60 * 60 * 1000);
  if (diffMonths < -6) candidate.setFullYear(now.getFullYear() + 1);
  else if (diffMonths > 6) candidate.setFullYear(now.getFullYear() - 1);
  return candidate;
}
function computeLoanStatus(returnDate: string): { dDay: number; isOverdue: boolean } {
  const ret = parseLoanDateMMDD(returnDate);
  if (!ret) return { dDay: 0, isOverdue: false };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  ret.setHours(0, 0, 0, 0);
  const days = Math.round((ret.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  return days >= 0 ? { dDay: -days, isOverdue: false } : { dDay: -days, isOverdue: true };
}
function annotateLoan(loan: any) {
  const { dDay, isOverdue } = computeLoanStatus(loan.returnDate);
  return { ...loan, dDay, isOverdue };
}
function stripSensitive(user: any) {
  if (!user || typeof user !== 'object') return user;
  const { password, ...rest } = user;
  return rest;
}

const BCRYPT_ROUNDS = 10;
function isHashed(pw: string): boolean { return typeof pw === 'string' && /^\$2[aby]\$/.test(pw); }
async function hashIfPlain(pw: string | undefined | null): Promise<string | undefined> {
  if (!pw) return undefined;
  if (isHashed(pw)) return pw;
  return await bcrypt.hash(pw, BCRYPT_ROUNDS);
}
async function verifyPassword(plain: string, stored: string): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (!plain || !stored) return { ok: false, needsRehash: false };
  if (isHashed(stored)) {
    const ok = await bcrypt.compare(plain, stored);
    return { ok, needsRehash: false };
  }
  return { ok: plain === stored, needsRehash: plain === stored };
}

async function mergeLoanStatus(books: any[]) {
  let loans: any[] = [];
  try { loans = await sheetsDb.listAll('loans'); }
  catch (e) { console.error('mergeLoanStatus: loans 읽기 실패', e); }
  const loanedBookIds = new Set(loans.map((l) => String(l.bookId)));
  return books.map((book: any) => ({ ...book, status: loanedBookIds.has(String(book.id)) ? 'borrowed' : 'available' }));
}

// =============================================================================
// API 엔드포인트
// =============================================================================
app.get('/api/books', async (req, res) => {
  try {
    if (cachedBooks.length > 0) {
      res.json(await mergeLoanStatus(cachedBooks));
      if (Date.now() - lastSyncAt > SYNC_COOLDOWN_MS) fetchBooksFromGoogleSheet();
      return;
    }
    const books = await fetchBooksFromGoogleSheet();
    res.json(await mergeLoanStatus(books));
  } catch (error) {
    console.error('API /api/books error:', error);
    res.json([]);
  }
});

// 전시 탭에 적은 내용이 제대로 먹었는지 확인하는 읽기 전용 엔드포인트.
// 도서코드를 잘못 적으면 조용히 무시되기 때문에, 틀린 코드를 집어내는 쪽이 중요하다.
app.get('/api/exhibits', async (_req, res) => {
  try {
    const today = todayKST();
    const rows = await readExhibitRows();
    const books = cachedBooks.length > 0 ? cachedBooks : await fetchBooksFromGoogleSheet();
    const byCode = new Map(books.map((b: any) => [String(b.id).toUpperCase(), b]));
    const show = (e: ExhibitRow) => ({
      도서코드: e.code,
      적어둔제목: e.title,
      실제제목: byCode.get(e.code)?.title ?? null,
      전시명: e.name,
      기간: `${e.start || '제한없음'} ~ ${e.end || '제한없음'}`,
      자리: e.spot,
    });
    res.json({
      기준일: today,
      전시중: rows.filter((e) => isExhibitActive(e, today)).map(show),
      시작전: rows.filter((e) => e.start && today < e.start).map(show),
      종료됨: rows.filter((e) => e.end && today > e.end).map(show),
      장서에없는코드: rows.filter((e) => !byCode.has(e.code)).map((e) => e.code),
    });
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

app.post('/api/books/sync', requireAdmin, async (req, res) => {
  try {
    const before = cachedBooks.length;
    const books = await fetchBooksFromGoogleSheet();
    res.json({ ok: true, booksCount: books.length, added: books.length - before, syncedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Force sync error:', error);
    res.status(500).json({ ok: false, error: '동기화에 실패했습니다.' });
  }
});

app.post('/api/books', async (req, res) => {
  res.json({ success: true, note: 'Books are now sourced from Google Sheets; POST is a no-op.' });
});

// 단일 도서를 구글 시트에 추가하고 캐시를 무효화
app.post('/api/books/add', requireAdmin, async (req, res) => {
  try {
    const { title, author, publisher, genre, isbn, cover, room, shelf, row, col } = req.body;

    if (!title || !room) {
      return res.status(400).json({ error: '제목(title)과 열람실(room)은 필수입니다.' });
    }
    if (!TARGET_SHEETS.includes(room)) {
      return res.status(400).json({ error: `유효하지 않은 열람실입니다. 가능한 값: ${TARGET_SHEETS.join(', ')}` });
    }

    const rows = await sheetsDb.listAll(room);
    const newCode = nextBookCode(room, rows);

    const newBook = {
      '위치': room,
      '도서코드': newCode,
      '제목': title,
      '저자': author || '',
      '출판사': publisher || '',
      '장르': genre || '일반',
      '서가': shelf || '',
      '행': row || '',
      '열': col || '',
      'ISBN': isbn || '',
      '표지': cover || '',
      '등록일': new Date().toISOString().split('T')[0],
    };

    // 서가(알파) → 행 → 열 순 정렬을 유지하도록 제자리에 끼워 넣는다.
    await insertBookRow(room, newBook, rows);

    await logActivity({ type: 'book_add', user: '관리자', book: title, action: room });

    // 캐시 무효화 — 다음 /api/books 호출 시 구글 시트에서 재동기화
    lastSyncAt = 0;

    res.json({ ok: true, bookId: newCode, title });
  } catch (error) {
    console.error('POST /api/books/add error:', error);
    res.status(500).json({ error: '도서 추가 중 오류가 발생했습니다.' });
  }
});

// =============================================================================
// 도서 행 조작 — 추가/수정/이동이 공통으로 쓰는 헬퍼
// =============================================================================

// 탭에 이미 쌓여 있는 도서코드 중 가장 큰 번호의 다음 코드를 만든다.
// 접두어가 탭마다 다르므로(X/Y/Z/J) 탭을 옮기면 코드도 새로 받아야 한다.
function nextBookCode(room: string, rows: any[]): string {
  const prefix = SHEET_PREFIX[room] || room.substring(0, 1);
  let maxCodeNum = 0;
  for (const r of rows) {
    const m = String(r['도서코드'] || '').match(new RegExp(`^${prefix}-?(\\d+)$`));
    if (m) maxCodeNum = Math.max(maxCodeNum, parseInt(m[1], 10));
  }
  return `${prefix}-${String(maxCodeNum + 1).padStart(5, '0')}`;
}

// 서가(알파) → 행(숫자) → 열(숫자) 순으로 정렬돼 있다는 전제로,
// 주어진 위치의 도서가 들어갈 데이터 행 인덱스(0-based)를 찾는다. null이면 맨 끝.
// "같은 위치(A,3,1)의 마지막 도서 바로 아래"에 들어가도록:
//   - maxShelf/Row/Col 로 역순(out-of-order) 행을 무시
//   - in-order 행 중 대상 위치 이하인 마지막 행을 추적(insertAfterIdx)
//   - 대상보다 큰 행이 나타나면 break → insertAfterIdx + 1 위치에 삽입
function findSortedInsertIndex(rows: any[], shelf: string, row: string, col: string): number | null {
  const newShelf = String(shelf || '');
  const newRowNum = parseFloat(String(row || '0')) || 0;
  const newColNum = parseFloat(String(col || '0')) || 0;

  let insertAfterIdx = -1; // -1이면 맨 앞에 삽입
  let foundGreater = false;
  let maxShelf = '', maxRowNum = 0, maxColNum = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rShelf = String(r['서가'] || '');
    if (!rShelf) continue; // 빈 행 건너뜀

    const rRowNum = parseFloat(String(r['행'] || '0')) || 0;
    const rColNum = parseFloat(String(r['열'] || '0')) || 0;

    // 역순 행 무시
    const inOrder =
      rShelf > maxShelf ||
      (rShelf === maxShelf && rRowNum > maxRowNum) ||
      (rShelf === maxShelf && rRowNum === maxRowNum && rColNum >= maxColNum);

    if (!inOrder) continue;

    maxShelf = rShelf;
    maxRowNum = rRowNum;
    maxColNum = rColNum;

    // 이 행이 대상 위치 이하(같은 그룹 포함)이면 → 삽입 후보로 갱신
    const existingLessOrEqual =
      rShelf < newShelf ||
      (rShelf === newShelf && rRowNum < newRowNum) ||
      (rShelf === newShelf && rRowNum === newRowNum && rColNum <= newColNum);

    if (existingLessOrEqual) {
      insertAfterIdx = i; // 같은 위치의 마지막 행을 계속 갱신
    } else {
      foundGreater = true; // 대상보다 큰 행 발견 → 여기서 중단
      break;
    }
  }

  if (!foundGreater) return null; // 대상보다 큰 행이 없음 → 맨 끝
  return insertAfterIdx + 1;
}

// 정렬 순서를 지켜 도서 행 하나를 탭에 넣는다. rows를 넘기면 다시 읽지 않는다.
async function insertBookRow(room: string, book: any, rows?: any[]): Promise<void> {
  const target = rows ?? (await sheetsDb.listAll(room));
  const idx = findSortedInsertIndex(target, String(book['서가'] || ''), String(book['행'] || ''), String(book['열'] || ''));
  if (idx === null) await sheetsDb.append(room, book);
  else await sheetsDb.insertAt(room, book, idx);
}

// 도서 탭은 'id'가 아니라 '도서코드'가 키라서 sheetsDb.updateById/findById를 쓸 수 없다.
// 네 탭을 훑어 그 코드가 있는 탭과 데이터 행 인덱스(0-based)를 찾는다.
async function findBookRow(code: string): Promise<{ room: string; rows: any[]; index: number } | null> {
  for (const room of TARGET_SHEETS) {
    let rows: any[];
    try { rows = await sheetsDb.listAll(room); }
    catch (e) { console.warn(`탭 "${room}" 읽기 실패:`, (e as Error).message); continue; }
    const index = rows.findIndex((r) => String(r['도서코드'] || '').trim() === code);
    if (index !== -1) return { room, rows, index };
  }
  return null;
}

// 데이터 행(0-based) 하나를 시트에서 삭제한다. 헤더가 시트의 0번 행.
async function deleteSheetRow(tab: string, dataRowIndex: number): Promise<void> {
  const gid = await getSheetGid(tab);
  const startIndex = dataRowIndex + 1;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: {
      requests: [{
        deleteDimension: { range: { sheetId: gid, dimension: 'ROWS', startIndex, endIndex: startIndex + 1 } },
      }],
    },
  });
}

// 도서코드나 제목이 바뀌면 loans의 bookId/bookTitle이 끊어진다. 해당 칸만 집어서 갱신한다.
// (sheetsDb.updateById는 행 전체를 다시 쓰는데, loans 헤더에는 수식이 깨진 #REF! 컬럼이
//  섞여 있어 통째로 덮어쓰면 그 칸들까지 날아간다.)
async function repointLoans(oldBookId: string, newBookId: string, newTitle?: string): Promise<number> {
  const headers = await getHeaders('loans');
  const idCol = headers.indexOf('bookId');
  const titleCol = headers.indexOf('bookTitle');
  if (idCol === -1) return 0;

  const loans = await sheetsDb.listAll('loans');
  const data: { range: string; values: string[][] }[] = [];
  let matched = 0;

  for (let i = 0; i < loans.length; i++) {
    if (String(loans[i].bookId || '').trim() !== oldBookId) continue;
    matched++;
    const sheetRow = i + 2;
    if (newBookId !== oldBookId) {
      data.push({ range: `loans!${colLetter(idCol)}${sheetRow}`, values: [[newBookId]] });
    }
    if (newTitle && titleCol !== -1 && String(loans[i].bookTitle || '').trim() !== newTitle) {
      data.push({ range: `loans!${colLetter(titleCol)}${sheetRow}`, values: [[newTitle]] });
    }
  }

  if (data.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: { valueInputOption: 'RAW', data },
    });
  }
  return matched;
}

// 기존 도서 수정 — 제목/저자/출판사/장르 수정, 서가·행·열 재배치, 열람실(탭) 이동.
// 열람실을 옮기면 탭마다 도서코드 접두어가 달라 코드를 새로 발급하므로,
// 그 코드를 들고 있는 loans 행의 bookId도 함께 고쳐야 대출 기록이 끊기지 않는다.
app.patch('/api/books/:id', requireAdmin, async (req, res) => {
  try {
    const code = String(req.params.id || '').trim();
    if (!code) return res.status(400).json({ error: '도서코드가 필요합니다.' });

    const found = await findBookRow(code);
    if (!found) return res.status(404).json({ error: `도서코드 ${code}에 해당하는 도서를 찾을 수 없습니다.` });

    const { title, author, publisher, genre, shelf, row, col, room } = req.body;
    const targetRoom = room === undefined || room === null || String(room).trim() === ''
      ? found.room
      : String(room).trim();
    if (!TARGET_SHEETS.includes(targetRoom)) {
      return res.status(400).json({ error: `유효하지 않은 열람실입니다. 가능한 값: ${TARGET_SHEETS.join(', ')}` });
    }

    // 넘어오지 않은 필드는 기존 값을 그대로 둔다.
    const cur = found.rows[found.index];
    const keep = (v: any, key: string) => (v === undefined || v === null ? String(cur[key] || '').trim() : String(v).trim());
    const next: any = {
      ...cur,
      '제목': keep(title, '제목'),
      '저자': keep(author, '저자'),
      '출판사': keep(publisher, '출판사'),
      '장르': keep(genre, '장르'),
      '서가': keep(shelf, '서가'),
      '행': keep(row, '행'),
      '열': keep(col, '열'),
    };
    if (!next['제목']) return res.status(400).json({ error: '제목은 비울 수 없습니다.' });

    const movedRoom = targetRoom !== found.room;
    const movedShelf =
      next['서가'] !== String(cur['서가'] || '').trim() ||
      next['행'] !== String(cur['행'] || '').trim() ||
      next['열'] !== String(cur['열'] || '').trim();
    const retitled = next['제목'] !== String(cur['제목'] || '').trim();

    let newCode = code;
    let loansFixed = 0;

    if (movedRoom) {
      const targetRows = await sheetsDb.listAll(targetRoom);
      newCode = nextBookCode(targetRoom, targetRows);
      // '위치' 열 표기는 탭마다 조금씩 다르다(2호집301호 탭은 "2호집 301호"). 그 탭의 기존 표기를 따른다.
      const roomLabel = String(targetRows.find((r) => String(r['위치'] || '').trim())?.['위치'] || targetRoom).trim();
      const moved = { ...next, '위치': roomLabel, '도서코드': newCode };

      // 넣기 → 지우기 순서를 지킬 것. 지우기를 먼저 하면 삽입이 실패했을 때 책이 사라진다.
      // (반대로 삽입 후 삭제가 실패하면 같은 책이 두 탭에 남으므로 복구는 가능하다.)
      await insertBookRow(targetRoom, moved, targetRows);
      await deleteSheetRow(found.room, found.index);
      loansFixed = await repointLoans(code, newCode, next['제목']);
    } else if (movedShelf) {
      // 같은 탭 안 재배치 — 셀만 고치면 정렬이 깨져서 이후 신규 도서가 엉뚱한 자리에 들어간다.
      // 행을 지우고 정렬 위치에 다시 끼워 넣는다.
      await deleteSheetRow(found.room, found.index);
      await insertBookRow(found.room, next, found.rows.filter((_, i) => i !== found.index));
      if (retitled) loansFixed = await repointLoans(code, code, next['제목']);
    } else {
      // 위치는 그대로 → 바뀐 칸만 덮어쓴다.
      const headers = await getHeaders(found.room);
      const sheetRow = found.index + 2;
      const data: { range: string; values: string[][] }[] = [];
      for (const key of ['제목', '저자', '출판사', '장르']) {
        if (next[key] === String(cur[key] || '').trim()) continue;
        const idx = headers.indexOf(key);
        if (idx === -1) continue;
        data.push({ range: `${found.room}!${colLetter(idx)}${sheetRow}`, values: [[next[key]]] });
      }
      if (data.length === 0) {
        return res.json({ ok: true, bookId: code, room: found.room, movedRoom: false, changed: false, loansFixed: 0 });
      }
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: SHEET_ID,
        requestBody: { valueInputOption: 'RAW', data },
      });
      if (retitled) loansFixed = await repointLoans(code, code, next['제목']);
    }

    await logActivity({
      type: 'book_edit',
      user: (req as any).authUser?.name || '관리자',
      book: next['제목'],
      action: movedRoom ? `${found.room} → ${targetRoom}` : '도서 정보 수정',
    });

    // 캐시 무효화 — 다음 /api/books 호출 시 구글 시트에서 재동기화
    lastSyncAt = 0;

    res.json({ ok: true, bookId: newCode, oldBookId: code, room: targetRoom, movedRoom, changed: true, loansFixed });
  } catch (error) {
    console.error('PATCH /api/books/:id error:', error);
    res.status(500).json({ error: '도서 수정 중 오류가 발생했습니다.' });
  }
});

// 컬럼 인덱스 → 시트 열 문자 (A, B, ..., Z, AA, AB, ...)
function colLetter(idx: number): string {
  if (idx < 26) return String.fromCharCode(65 + idx);
  return String.fromCharCode(64 + Math.floor(idx / 26)) + String.fromCharCode(65 + (idx % 26));
}

// 표지/ISBN이 없는 도서를 카카오 Books API로 채우고 구글 시트에 일괄 업데이트
app.post('/api/books/enrich-covers', requireAdmin, async (req, res) => {
  try {
    const kakaoKey = process.env.VITE_KAKAO_API_KEY || process.env.KAKAO_API_KEY;
    if (!kakaoKey) return res.status(500).json({ error: 'KAKAO API 키가 설정되지 않았습니다.' });

    const targetRoom = req.body.room as string | undefined;
    const rooms = targetRoom ? TARGET_SHEETS.filter(r => r === targetRoom) : TARGET_SHEETS;
    if (rooms.length === 0) return res.status(400).json({ error: '유효하지 않은 열람실입니다.' });

    const isbnCache = await loadIsbnCache();
    let updated = 0, notFound = 0, skipped = 0;

    for (const room of rooms) {
      let rows: any[];
      try { rows = await sheetsDb.listAll(room); }
      catch (e) { console.warn(`enrich: 탭 "${room}" 읽기 실패`, (e as Error).message); continue; }

      const headers = await getHeaders(room);
      const coverColIdx = headers.indexOf('표지');
      const isbnColIdx = headers.indexOf('ISBN');
      if (coverColIdx === -1) { console.warn(`enrich: "${room}" 탭에 표지 컬럼 없음`); continue; }

      // 1단계: 카카오 API로 표지/ISBN 수집
      type CellUpdate = { range: string; values: string[][] };
      const cellUpdates: CellUpdate[] = [];

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const title = String(r['제목'] || '').trim();
        const author = String(r['저자'] || '').trim();
        const existingCover = String(r['표지'] || '').trim();
        const existingIsbn = String(r['ISBN'] || '').trim();

        if (!title) { skipped++; continue; }
        if (existingCover && !existingCover.includes('picsum.photos')) { skipped++; continue; }

        const cacheKey = isbnKey(title, author);
        const cached = isbnCache[cacheKey];
        let cover = (cached?.cover && !cached.cover.includes('picsum.photos')) ? cached.cover : '';
        let isbn = existingIsbn || cached?.isbn || '';

        if (!cover) {
          try {
            await new Promise((resolve) => setTimeout(resolve, 200));
            const resp = await fetch(
              `https://dapi.kakao.com/v3/search/book?target=title&query=${encodeURIComponent(title)}&size=3`,
              { headers: { Authorization: `KakaoAK ${kakaoKey}` } },
            );
            const data = await resp.json() as any;
            const doc = data.documents?.[0];
            if (doc?.thumbnail) {
              cover = doc.thumbnail;
              isbn = isbn || doc.isbn?.split(' ')[0] || '';
              isbnCache[cacheKey] = { isbn, cover };
            }
          } catch (e) {
            console.error(`enrich: "${title}" 카카오 요청 실패`, e);
          }
        }

        if (!cover) { notFound++; continue; }

        const sheetRow = i + 2;
        cellUpdates.push({ range: `${room}!${colLetter(coverColIdx)}${sheetRow}`, values: [[cover]] });
        if (isbnColIdx >= 0 && isbn && !existingIsbn) {
          cellUpdates.push({ range: `${room}!${colLetter(isbnColIdx)}${sheetRow}`, values: [[isbn]] });
        }
        updated++;
      }

      // 2단계: 수집된 업데이트를 단일 batchUpdate 호출로 시트에 반영
      if (cellUpdates.length > 0) {
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId: SHEET_ID,
          requestBody: {
            valueInputOption: 'RAW',
            data: cellUpdates.map(u => ({ range: u.range, values: u.values })),
          },
        });
        console.log(`enrich "${room}": ${updated}건 시트 업데이트 완료`);
      }
    }

    try { await fs.writeFile(ISBN_CACHE_PATH, JSON.stringify(isbnCache, null, 2), 'utf-8'); } catch {}
    lastSyncAt = 0;

    res.json({ updated, notFound, skipped, total: updated + notFound + skipped });
  } catch (e) {
    console.error('POST /api/books/enrich-covers error:', e);
    res.status(500).json({ error: '표지 채우기 중 오류가 발생했습니다.' });
  }
});

app.get('/api/applications', requireAdmin, async (req, res) => {
  try { res.json(await sheetsDb.listAll('applications')); }
  catch (error) { console.error('GET /api/applications error:', error); res.json([]); }
});

app.post('/api/applications', async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const phone = (req.body.phone || '').trim();

    // 동일 이름+전화번호로 이미 대기 중인 신청 또는 승인된 회원이 있으면 거절
    const [existing, existingUsers] = await Promise.all([
      sheetsDb.listAll('applications'),
      sheetsDb.listAll('users'),
    ]);
    if (existing.some((a: any) => a.name === name && a.phone === phone)) {
      return res.status(409).json({ error: '이미 가입 신청이 접수되어 있습니다. 관리자 승인을 기다려 주세요.' });
    }
    if (existingUsers.some((u: any) => u.name === name && u.phone === phone)) {
      return res.status(409).json({ error: '이미 가입된 회원입니다. 로그인 화면에서 로그인해 주세요.' });
    }

    const hashedPassword = await hashIfPlain(req.body.password);
    const newApp = {
      id: Date.now(),
      name, phone,
      password: hashedPassword || '',
      date: new Date().toLocaleDateString('ko-KR').replace(/\. /g, '.').replace(/\.$/, ''),
      status: 'pending',
    };
    await sheetsDb.append('applications', newApp);
    res.json(newApp);
  } catch (error) {
    console.error('Save application error:', error);
    res.status(500).json({ error: 'Failed to save application', details: error instanceof Error ? error.message : String(error) });
  }
});

app.delete('/api/applications/:id', requireAdmin, async (req, res) => {
  try {
    await sheetsDb.deleteById('applications', parseInt(req.params.id));
    res.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/applications error:', error);
    res.status(500).json({ error: 'Failed to delete application' });
  }
});

app.get('/api/users', requireAdmin, async (req, res) => {
  try {
    const users = await sheetsDb.listAll('users');
    res.json(users.map(stripSensitive));
  } catch (error) {
    console.error('GET /api/users error:', error);
    res.json([]);
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { name, password } = req.body || {};
    if (!name || !password) return res.status(400).json({ error: '이름과 비밀번호를 입력해 주세요.' });
    const users = await sheetsDb.listAll('users');
    const user = users.find((u) => u.name === name);
    if (!user) return res.status(401).json({ error: '이름 또는 비밀번호가 일치하지 않습니다.' });
    const { ok, needsRehash } = await verifyPassword(password, user.password);
    if (!ok) return res.status(401).json({ error: '이름 또는 비밀번호가 일치하지 않습니다.' });
    if (needsRehash) {
      const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS);
      await sheetsDb.updateById('users', user.id, { password: hashed });
      console.log(`[login] auto-rehashed password for user "${name}"`);
    }
    const token = signToken(user);
    res.json({ ...stripSensitive(user), token });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: '로그인 처리 중 오류가 발생했습니다.' });
  }
});

app.post('/api/users', requireAdmin, async (req, res) => {
  try {
    const hashedPassword = await hashIfPlain(req.body.password);

    let newId = req.body.id;
    const existingUsers = await sheetsDb.listAll('users');

    // 동일 이름의 회원이 이미 존재하면 중복 생성 방지
    const dupName = (req.body.name || '').trim();
    if (existingUsers.some((u: any) => u.name === dupName)) {
      return res.status(409).json({ error: `'${dupName}' 이름의 회원이 이미 존재합니다.` });
    }

    if (!newId) {
      const maxNum = existingUsers.reduce((max: number, u: any) => {
        const m = String(u.id).match(/^M-(\d+)$/);
        return m ? Math.max(max, parseInt(m[1], 10)) : max;
      }, 0);
      newId = `M-${String(maxNum + 1).padStart(3, '0')}`;
    }

    const newUser = {
      ...req.body,
      ...(hashedPassword ? { password: hashedPassword } : {}),
      id: newId,
      joined: new Date().toLocaleDateString('ko-KR').replace(/\. /g, '.').replace(/\.$/, ''),
      loans: 0,
    };
    await sheetsDb.append('users', newUser);
    await logActivity({
      type: 'signup',
      user: newUser.name,
      action: '회원 가입 승인',
      book: req.body.level === '관리자' ? '관리자' : '일반',
    });
    res.json(newUser);
  } catch (error) {
    console.error('POST /api/users error:', error);
    res.status(500).json({ error: 'Failed to save user' });
  }
});

app.put('/api/users/:id', requireAuth, async (req, res) => {
  try {
    const authUser = (req as any).authUser as AuthPayload;
    const { id } = req.params;
    const isAdmin = authUser.level === '관리자';
    if (!isAdmin && authUser.id !== id) {
      return res.status(403).json({ error: '본인 정보만 수정할 수 있습니다.' });
    }
    const updateData = { ...req.body };
    if (!isAdmin) delete updateData.level; // 일반 회원은 권한(level) 변경 불가 — 관리자 자기 승격 방지
    if (updateData.password) updateData.password = await hashIfPlain(updateData.password);
    else delete updateData.password;
    // 프로필 이미지: Vercel 환경에서는 디스크 저장 불가 → base64를 직접 시트에 저장 (작은 이미지만)
    // 로컬에서는 파일로 저장 후 URL로 교체
    if (typeof updateData.profileImage === 'string' && updateData.profileImage.startsWith('data:image/') && !process.env.VERCEL) {
      try {
        const m = /^data:image\/(\w+);base64,(.+)$/.exec(updateData.profileImage);
        if (m) {
          const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
          const buf = Buffer.from(m[2], 'base64');
          try { await fs.mkdir(AVATARS_DIR, { recursive: true }); } catch {}
          const fname = `${id}.${ext}`;
          await fs.writeFile(path.join(AVATARS_DIR, fname), buf);
          updateData.profileImage = `/api/avatars/${fname}?v=${Date.now()}`;
        }
      } catch (e) { console.error('avatar save error:', e); }
    }
    await sheetsDb.updateById('users', id, updateData);
    res.json({ success: true, profileImage: updateData.profileImage });
  } catch (error) {
    console.error('PUT /api/users error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// 대출 중인 bookId가 현재 도서 목록에 없는 항목을 찾아 bookTitle로 재매핑
// GET  → 불일치 목록 조회 (dry-run)
// POST → 실제 업데이트 실행
app.get('/api/admin/fix-loan-bookids', requireAdmin, async (req, res) => {
  try {
    const [loans, books] = await Promise.all([
      sheetsDb.listAll('loans'),
      fetchBooksFromGoogleSheet(),
    ]);
    const bookByTitle = new Map<string, string>();
    for (const b of books) bookByTitle.set(String(b.title).trim(), String(b.id));

    const mismatches = loans
      .filter((l) => !books.some((b) => String(b.id) === String(l.bookId)))
      .map((l) => ({
        loanId: l.id,
        userName: l.userName,
        bookTitle: l.bookTitle,
        oldBookId: l.bookId,
        newBookId: bookByTitle.get(String(l.bookTitle).trim()) || null,
      }));
    res.json({ total: loans.length, mismatches });
  } catch (error) {
    console.error('GET /api/admin/fix-loan-bookids error:', error);
    res.status(500).json({ error: String(error) });
  }
});

app.post('/api/admin/fix-loan-bookids', requireAdmin, async (req, res) => {
  try {
    const [loans, books] = await Promise.all([
      sheetsDb.listAll('loans'),
      fetchBooksFromGoogleSheet(),
    ]);
    const bookByTitle = new Map<string, string>();
    for (const b of books) bookByTitle.set(String(b.title).trim(), String(b.id));

    const results: any[] = [];
    for (const l of loans) {
      if (books.some((b) => String(b.id) === String(l.bookId))) continue;
      const newId = bookByTitle.get(String(l.bookTitle).trim());
      if (!newId) {
        results.push({ loanId: l.id, userName: l.userName, bookTitle: l.bookTitle, status: 'no_match' });
        continue;
      }
      await sheetsDb.updateById('loans', l.id, { bookId: newId });
      results.push({ loanId: l.id, userName: l.userName, bookTitle: l.bookTitle, oldBookId: l.bookId, newBookId: newId, status: 'updated' });
    }
    res.json({ results });
  } catch (error) {
    console.error('POST /api/admin/fix-loan-bookids error:', error);
    res.status(500).json({ error: String(error) });
  }
});

app.get('/api/admin/loans', requireAdmin, async (req, res) => {
  try {
    const loans = await sheetsDb.listAll('loans');
    res.json(loans.map(annotateLoan));
  } catch (error) {
    console.error('GET /api/admin/loans error:', error);
    res.json([]);
  }
});

app.delete('/api/users/:id', requireAdmin, async (req, res) => {
  try {
    await sheetsDb.deleteById('users', req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/users error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

app.get('/api/loans/:userId', requireAuth, async (req, res) => {
  try {
    const authUser = (req as any).authUser as AuthPayload;
    const { userId } = req.params;
    if (authUser.level !== '관리자' && authUser.id !== userId) {
      return res.status(403).json({ error: '본인의 대출 내역만 조회할 수 있습니다.' });
    }
    const loans = await sheetsDb.listAll('loans');
    res.json(loans.filter((l) => l.userId === userId).map(annotateLoan));
  } catch (error) {
    console.error('GET /api/loans/:userId error:', error);
    res.json([]);
  }
});

app.post('/api/loans', requireAuth, async (req, res) => {
  try {
    const authUser = (req as any).authUser as AuthPayload;
    const { bookId, userId } = req.body;
    if (authUser.level !== '관리자' && authUser.id !== userId) {
      return res.status(403).json({ error: '본인 명의로만 대출할 수 있습니다.' });
    }
    const loans = await sheetsDb.listAll('loans');
    if (loans.some((l) => String(l.bookId) === String(bookId))) {
      return res.status(400).json({ error: 'Already borrowed' });
    }
    const newLoan = { id: Date.now(), ...req.body };
    await sheetsDb.append('loans', newLoan);
    await logActivity({
      type: 'borrow',
      user: newLoan.userName || '회원',
      book: newLoan.bookTitle || '도서',
      action: '대출',
    });
    res.json(newLoan);
  } catch (error) {
    console.error('POST /api/loans error:', error);
    res.status(500).json({ error: 'Failed to save loan' });
  }
});

app.delete('/api/loans/:id', requireAuth, async (req, res) => {
  try {
    const authUser = (req as any).authUser as AuthPayload;
    const id = parseInt(req.params.id);
    const loanToDelete = await sheetsDb.findById('loans', id);
    if (loanToDelete && authUser.level !== '관리자' && String(loanToDelete.userId) !== String(authUser.id)) {
      return res.status(403).json({ error: '본인의 대출만 반납할 수 있습니다.' });
    }
    await sheetsDb.deleteById('loans', id);
    if (loanToDelete) {
      await logActivity({
        type: 'return',
        user: loanToDelete.userName || '회원',
        book: loanToDelete.bookTitle || '도서',
        action: '반납',
      });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/loans error:', error);
    res.status(500).json({ error: 'Failed to delete loan' });
  }
});

// 대출 연장 폐지 — 최초 대출을 4주로 주기로 하면서 PUT /api/loans/:id 는 사용처가 없어 제거.

app.get('/api/activities', requireAdmin, async (req, res) => {
  try {
    const all = await sheetsDb.listAll('activities');
    all.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
    res.json(all.slice(0, 100));
  } catch (error) {
    console.error('GET /api/activities error:', error);
    res.json([]);
  }
});

// 사용자별 대출 기록 — 대출 항목마다 반납일 매칭해서 반환
app.get('/api/history', requireAuth, async (req, res) => {
  try {
    const authUser = (req as any).authUser as AuthPayload;
    const name = String(req.query.name || '').trim();
    if (!name) return res.json([]);
    if (authUser.level !== '관리자' && authUser.name !== name) {
      return res.status(403).json({ error: '본인의 기록만 조회할 수 있습니다.' });
    }
    const all = await sheetsDb.listAll('activities');
    const userActs = all
      .filter((a) => a.user === name)
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));

    const result: any[] = [];
    for (const act of userActs) {
      if (act.type !== 'borrow') continue;
      // 같은 책의 다음 반납 기록 찾기
      const ret = userActs.find(
        (r) => r.type === 'return' && r.book === act.book && r.time > act.time
      );
      result.push({
        book: act.book,
        borrowTime: act.time,
        returnTime: ret?.time || null,
      });
    }
    result.sort((a, b) => (b.borrowTime || '').localeCompare(a.borrowTime || ''));
    res.json(result);
  } catch (error) {
    console.error('GET /api/history error:', error);
    res.json([]);
  }
});

// 로컬 개발에서만 listen, Vercel에서는 default export만 사용
if (!process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DB Server running at http://0.0.0.0:${PORT}`);
  });
}

export default app;
