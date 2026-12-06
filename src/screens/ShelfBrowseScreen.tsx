// 서가 둘러보기 — 책장 그림에서 칸을 고른다.
//
// 칸에는 자리 번호와 대표 장르만 둔다. 권수를 같이 넣어 보니 숫자가 먼저 읽혀서
// '어느 칸이 무슨 칸인지'가 묻혔다. 숫자는 칸을 열고 들어간 섹션 화면에 있다.
//
// 권수 줄은 서가 탭 '아래'에 있어야 한다. 위에 두면 A·B를 합친 수로 읽힌다.
//
// 고른 서가(탭)는 이 화면이 아니라 App이 들고 있다. 칸을 열면 섹션 화면이
// 대신 그려지면서 이 화면이 언마운트되는데, 여기에 두면 뒤로 왔을 때
// 첫 서가로 되돌아간다 — 안방을 보다 뒤로 가면 거실이 나왔다.
import React from 'react';
import { ScreenWrapper } from '../components/Layout';
import type { RoomInfo } from '../shelfMap';

// 별빛책방은 한 서가가 14열이라 390px 폭에 다 넣으면 한 칸이 26px밖에 안 된다.
// 장르 이름이 들어갈 수 없으니 이런 서가만 가로로 굴린다.
const MIN_CELL = 64;

export const ShelfBrowseScreen = ({
  room,
  shelfName,
  onPickShelf,
  onPickCell,
}: {
  room: RoomInfo;
  /** 빈 문자열이면 그 열람실의 첫 서가. */
  shelfName: string;
  onPickShelf: (shelf: string) => void;
  onPickCell: (shelf: string, row: string, col: string) => void;
}) => {
  const shelf = room.shelves.find((s) => s.name === shelfName) || room.shelves[0];

  if (!shelf) {
    return (
      <ScreenWrapper>
        <h1 className="text-2xl font-black mt-2 mb-2" style={{ color: '#1a1c16' }}>{room.name}</h1>
        <p className="text-sm" style={{ color: '#8a8f7e' }}>아직 등록된 책이 없어요.</p>
      </ScreenWrapper>
    );
  }

  const label = (name: string) => (/^[A-Za-z]$/.test(name) ? `${name}서가` : name);
  const scrolls = shelf.cols.length * MIN_CELL > 330;

  return (
    <ScreenWrapper>
      <h1 className="text-2xl font-black mt-2" style={{ color: '#1a1c16', letterSpacing: '-0.4px' }}>
        {room.name}
      </h1>

      {/* 서가 탭 */}
      <div className="flex justify-center mt-4" style={{ borderBottom: '1px solid #e2e3d6' }}>
        {room.shelves.map((s) => {
          const on = s.name === shelf.name;
          return (
            <button
              key={s.name}
              onClick={() => onPickShelf(s.name)}
              className="text-sm font-black transition-colors"
              style={{
                padding: '0 22px 9px',
                color: on ? '#476500' : '#a9ad9c',
                borderBottom: on ? '2px solid #476500' : '2px solid transparent',
                marginBottom: '-1px',
              }}
            >
              {label(s.name)}
            </button>
          );
        })}
      </div>

      {/* 지금 고른 서가의 수 */}
      <div className="text-center text-xs mt-3" style={{ color: '#8a8f7e' }}>
        {shelf.total.toLocaleString()}권
        {shelf.borrowed > 0 ? ` · ${shelf.borrowed}권 대출 중` : ' · 대출 중 없음'}
      </div>

      <div className="text-center text-[11px] mt-3 mb-2.5" style={{ color: '#8a8f7e' }}>
        칸마다 가장 많은 장르입니다. 눌러서 책을 보세요.
      </div>

      {/* 책장 */}
      <div className={scrolls ? 'overflow-x-auto scrollbar-hide -mx-1 px-1' : ''}>
        <div
          style={{
            border: '2px solid #b9a984',
            borderRadius: 5,
            background: '#fffdf7',
            padding: 3,
            minWidth: scrolls ? shelf.cols.length * MIN_CELL : undefined,
          }}
        >
          {shelf.rows.map((row, ri) => (
            <div
              key={row}
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${shelf.cols.length}, minmax(0, 1fr))`,
                borderBottom: ri === shelf.rows.length - 1 ? undefined : '3px solid #d8cdb2',
              }}
            >
              {shelf.cols.map((col, ci) => {
                const cell = shelf.cells.get(`${row}-${col}`);
                const edge = ci === shelf.cols.length - 1 ? undefined : '1px solid #ece4d4';
                if (!cell || cell.books.length === 0) {
                  return (
                    <div key={col} style={{ textAlign: 'center', padding: '14px 2px', borderRight: edge }}>
                      <div style={{ fontSize: 12, color: '#ddd8c8' }}>·</div>
                    </div>
                  );
                }
                return (
                  <button
                    key={col}
                    onClick={() => onPickCell(shelf.name, row, col)}
                    className="active:opacity-60 transition-opacity"
                    style={{ textAlign: 'center', padding: '12px 2px', borderRight: edge }}
                  >
                    <div style={{ fontSize: 9, fontWeight: 700, color: '#bcb5a0', letterSpacing: '0.5px' }}>
                      {row}-{col}
                    </div>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 900,
                        color: '#3b4a2a',
                        marginTop: 5,
                        letterSpacing: '-0.3px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {cell.genre || '—'}
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {scrolls && (
        <div className="text-center text-[10px] mt-2" style={{ color: '#aeb39f' }}>
          좌우로 밀어 나머지 칸을 보세요.
        </div>
      )}
    </ScreenWrapper>
  );
};
