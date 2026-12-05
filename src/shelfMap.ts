// 서가 둘러보기용 집계 — 열람실 → 서가 → 행·열 칸.
//
// 책의 location은 '지금 어디 있나'다. 전시 중인 책은 location이 2호집지하로
// 덮여 있으므로, 둘러보기에서는 exhibit.home(평소 자리)을 자리로 삼는다.
// 그래야 "A서가 4행 1열에 꽂혀 있어야 할 책" 목록이 온전해지고,
// 서가를 점검할 때 비어 있는 이유(대출 중인지 전시 나갔는지)를 알 수 있다.
//
// 2호집지하는 책이 상주하지 않는 전시 공간이라 둘러볼 서가가 없다. src/screens/admin/bookLocations.ts
// 와 같은 이유로 여기서도 빠진다.
import type { Book } from './types';

export const BROWSE_ROOMS = ['새벽도서관', '별빛책방', '2호집301호', '오늘제주'];

/** 지금 그 자리에 책이 없는 이유. */
export type BookState = 'available' | 'borrowed' | 'exhibit';

export interface CellInfo {
  row: string;
  col: string;
  books: Book[];
  borrowed: number;
  exhibited: number;
  /** 그 칸에서 가장 많은 장르. 책이 없으면 빈 문자열. */
  genre: string;
}

export interface ShelfInfo {
  name: string;
  total: number;
  borrowed: number;
  rows: string[];
  cols: string[];
  /** `${row}-${col}` → 칸 */
  cells: Map<string, CellInfo>;
}

export interface RoomInfo {
  name: string;
  total: number;
  borrowed: number;
  shelves: ShelfInfo[];
}

/** 평소 자리. 전시 중이면 전시 나가기 전 자리. */
export const homeOf = (b: Book) => b.exhibit?.home || b.location;

export const stateOf = (b: Book): BookState =>
  // 대출이 먼저다. 전시 중에도 대출할 수 있는데, 찾는 사람에게는
  // '전시대에 있다'보다 '남이 빌려 갔다'가 더 중요한 정보다.
  b.status === 'borrowed' || b.status === 'overdue' ? 'borrowed' : b.exhibit ? 'exhibit' : 'available';

// 장르는 시트에 '역사/인문', '실용/글쓰기'처럼 자유롭게 적혀 있다.
// 칸을 한 낱말로 요약하려면 첫 마디만 보는 편이 잘 묶인다 —
// 역사·역사/인문·역사/과학이 모두 '역사'가 된다.
export const mainGenre = (g: string) => String(g || '').split(/[\/·,>]/)[0].trim();

function topGenre(books: Book[]): string {
  const count = new Map<string, number>();
  for (const b of books) {
    const g = mainGenre(b.genre);
    if (!g || g === '-') continue;
    count.set(g, (count.get(g) || 0) + 1);
  }
  let best = '';
  let n = 0;
  // Map은 넣은 순서를 지키므로, 수가 같으면 칸에서 먼저 나온 장르가 이긴다.
  for (const [g, c] of count) if (c > n) { best = g; n = c; }
  return best;
}

/** 1부터 데이터에 있는 가장 큰 번호까지. 책이 없는 칸도 자리로 보여야 한다. */
function axis(values: Set<string>): string[] {
  let max = 0;
  for (const v of values) {
    const n = parseInt(v, 10);
    if (!isNaN(n) && n > max) max = n;
  }
  return Array.from({ length: max }, (_, i) => String(i + 1));
}

export function buildRooms(books: Book[]): RoomInfo[] {
  const rooms = new Map<string, Map<string, Book[]>>();

  for (const b of books) {
    const home = homeOf(b);
    const room = String(home?.room || '').trim();
    const shelf = String(home?.shelf || '').trim();
    if (!room || !shelf || shelf === '-') continue;
    if (!BROWSE_ROOMS.includes(room)) continue;
    if (!rooms.has(room)) rooms.set(room, new Map());
    const shelves = rooms.get(room)!;
    if (!shelves.has(shelf)) shelves.set(shelf, []);
    shelves.get(shelf)!.push(b);
  }

  const out: RoomInfo[] = [];
  for (const name of BROWSE_ROOMS) {
    const shelves = rooms.get(name);
    if (!shelves) continue;

    const shelfInfos: ShelfInfo[] = [];
    for (const shelfName of [...shelves.keys()].sort()) {
      const list = shelves.get(shelfName)!;
      const rowVals = new Set<string>();
      const colVals = new Set<string>();
      const buckets = new Map<string, Book[]>();

      for (const b of list) {
        const home = homeOf(b);
        const row = String(home.row ?? '').trim();
        const col = String(home.col ?? '').trim();
        rowVals.add(row);
        colVals.add(col);
        const key = `${row}-${col}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(b);
      }

      const rows = axis(rowVals);
      const cols = axis(colVals);
      const cells = new Map<string, CellInfo>();
      for (const row of rows) {
        for (const col of cols) {
          const key = `${row}-${col}`;
          const cellBooks = buckets.get(key) || [];
          cells.set(key, {
            row,
            col,
            books: cellBooks,
            borrowed: cellBooks.filter((b) => stateOf(b) === 'borrowed').length,
            exhibited: cellBooks.filter((b) => stateOf(b) === 'exhibit').length,
            genre: topGenre(cellBooks),
          });
        }
      }

      shelfInfos.push({
        name: shelfName,
        total: list.length,
        borrowed: list.filter((b) => stateOf(b) === 'borrowed').length,
        rows,
        cols,
        cells,
      });
    }

    out.push({
      name,
      total: shelfInfos.reduce((n, s) => n + s.total, 0),
      borrowed: shelfInfos.reduce((n, s) => n + s.borrowed, 0),
      shelves: shelfInfos,
    });
  }
  return out;
}
