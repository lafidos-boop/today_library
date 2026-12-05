// 한 칸 안의 책 — 서가 둘러보기에서 칸을 누르면 온다.
//
// 서가 정보와 책 목록이 같은 바탕에 있으면 어디까지가 '이 칸 설명'인지 흐려진다.
// 위는 올리브 띠, 아래는 흰 패널로 바탕을 갈랐다.
//
// 책 한 권이 한 줄이다. 제목과 저자만 두고 출판사를 뺐더니 한 화면에 들어오는
// 권수가 두 배가 됐다. 서가를 훑는 화면이라 한 번에 많이 보이는 쪽이 낫다.
//
// 대출 중이거나 전시 나간 책도 목록에 둔다 — 그 칸에 '꽂혀 있어야 할' 책이니까.
// 지금 자리에 없다는 건 바탕과 글자색을 눌러서 알린다.
import React from 'react';
import { ScreenWrapper } from '../components/Layout';
import { stateOf } from '../shelfMap';
import type { CellInfo } from '../shelfMap';
import type { Book } from '../types';

const shelfLabel = (name: string) => (/^[A-Za-z]$/.test(name) ? `${name}서가` : name);

export const ShelfSectionScreen = ({
  room,
  shelf,
  cell,
  selectBook,
}: {
  room: string;
  shelf: string;
  cell: CellInfo;
  selectBook: (b: Book) => void;
}) => {
  const away = cell.borrowed + cell.exhibited;
  const awayText =
    cell.borrowed && cell.exhibited
      ? `${cell.borrowed}권 대출 중 · ${cell.exhibited}권 전시 중`
      : cell.borrowed
      ? `${cell.borrowed}권 대출 중`
      : cell.exhibited
      ? `${cell.exhibited}권 전시 중`
      : '모두 서가에';

  return (
    <ScreenWrapper>
      {/* 서가 정보 — 올리브 띠 */}
      <div className="-mt-4 -mx-6 px-6 pt-5 pb-5 text-center" style={{ background: '#e9eedb' }}>
        <div className="text-xl font-black" style={{ color: '#2f3a22', letterSpacing: '-0.4px' }}>
          {room}
        </div>
        <div className="text-xl font-black mt-1.5" style={{ color: '#2f3a22', letterSpacing: '-0.4px' }}>
          {shelfLabel(shelf)}
          <span style={{ color: '#aeb79a', fontWeight: 700, margin: '0 6px' }}>·</span>
          {cell.row}행 {cell.col}열
        </div>
        <div className="mt-3">
          <span
            className="inline-flex items-center"
            style={{ background: '#fff', borderRadius: 999, padding: '9px 6px' }}
          >
            {cell.genre && (
              <>
                <span style={{ padding: '0 15px', fontSize: 12, fontWeight: 900, color: '#476500' }}>
                  {cell.genre}
                </span>
                <span style={{ width: 1, height: 11, background: '#e7e9db' }} />
              </>
            )}
            <span style={{ padding: '0 15px', fontSize: 12, fontWeight: 700, color: '#6b7360' }}>
              {cell.books.length}권
            </span>
            <span style={{ width: 1, height: 11, background: '#e7e9db' }} />
            <span style={{ padding: '0 15px', fontSize: 12, fontWeight: 700, color: '#6b7360' }}>
              {awayText}
            </span>
          </span>
        </div>
      </div>

      {/* 책 목록 */}
      <div className="flex items-baseline mt-4 mb-2 px-0.5">
        <span className="flex-1 text-[11px] font-black tracking-widest" style={{ color: '#8a8f7e' }}>
          이 칸의 책
        </span>
        <span className="text-[11px] font-bold" style={{ color: '#aeb39f' }}>
          {cell.books.length}권
        </span>
      </div>

      {cell.books.length === 0 ? (
        <div className="rounded-[18px] bg-white py-10 text-center text-sm" style={{ color: '#9aa08c' }}>
          이 칸은 비어 있어요.
        </div>
      ) : (
        <div className="rounded-[18px] overflow-hidden bg-white">
          {cell.books.map((b, i) => {
            const state = stateOf(b);
            const out = state !== 'available';
            return (
              <button
                key={`${b.id}-${i}`}
                onClick={() => selectBook(b)}
                className="w-full flex items-center gap-2.5 text-left active:opacity-60 transition-opacity"
                style={{
                  padding: '9px 15px',
                  background: out ? '#f2f2ea' : undefined,
                  borderBottom: i === cell.books.length - 1 ? undefined : '1px solid #f1f2e8',
                }}
              >
                <span
                  className="flex-1 min-w-0 truncate"
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    letterSpacing: '-0.3px',
                    color: out ? '#a8ac9a' : '#1a1c16',
                  }}
                >
                  {b.title}
                </span>
                {out && (
                  <span
                    className="flex-none whitespace-nowrap"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: '#8b907c',
                      background: '#e5e7d8',
                      borderRadius: 999,
                      padding: '2px 8px',
                    }}
                  >
                    {state === 'borrowed' ? '대출 중' : '전시 중'}
                  </span>
                )}
                <span
                  className="min-w-0 truncate text-right"
                  style={{
                    flex: '0 1 auto',
                    maxWidth: 88,
                    fontSize: 11.5,
                    color: out ? '#b7bbaa' : '#9aa08c',
                  }}
                >
                  {b.author}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </ScreenWrapper>
  );
};
