// 열람실별 서가/행/열 선택지 — 각 열람실 시트에 실제로 쓰이고 있는 값의 범위와 맞춰야 한다.
// 도서 업로드(BookSearchUpload)와 도서 수정(BookEdit)이 함께 쓴다.

// 낱권으로 책을 꽂을 수 있는 열람실.
// 2호집지하(K서가)는 김근태도서관 단체 대출 도서를 통째로 교체하는 칸이라 낱권 추가 대상이 아니다.
export const ROOMS = ['새벽도서관', '별빛책방', '2호집301호'];

export const SHELF_OPTIONS: Record<string, string[]> = {
  '새벽도서관': ['A', 'B'],
  '별빛책방': ['D', 'E', 'F', 'G'],
  '2호집301호': ['J'],
  '2호집지하': ['K'],
};
export const ROW_OPTIONS: Record<string, string[]> = {
  '새벽도서관': ['1', '2', '3', '4', '5', '6', '7'],
  '별빛책방': ['1', '2', '3'],
  '2호집301호': ['1', '2', '3', '4', '5', '6'],
  '2호집지하': ['1'],
};
export const COL_OPTIONS: Record<string, string[]> = {
  '새벽도서관': ['1', '2', '3', '4', '5'],
  '별빛책방': ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14'],
  '2호집301호': ['1', '2', '3', '4', '5'],
  '2호집지하': ['1'],
};

// 시트에 들어 있는 값이 선택지 범위를 벗어나 있어도 수정 폼에서 사라지지 않도록 현재 값을 끼워 넣는다.
export function withCurrent(options: string[] | undefined, current: string): string[] {
  const base = options || [];
  const c = String(current || '').trim();
  if (!c || c === '-' || base.includes(c)) return base;
  return [...base, c];
}
