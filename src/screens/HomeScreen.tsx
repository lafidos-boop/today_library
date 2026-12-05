// 홈 화면 — 환영 인사, 대출 요약, 검색바, 신착, 서가에서 찾기.
//
// 선과 테두리로 영역을 나누던 것을 톤이 다른 '면'으로 나누는 쪽으로 바꿨다(안 2).
// 인사말과 대출 현황이 한 올리브 패널에 들어가고, 숫자만 흰 알약으로 떠 있다.
// 담는 내용은 전과 같다 — 모양만 다르다.
//
// QR코드 버튼이 있었으나 onClick 없이 모양만 있던 자리라 걷어냈다.
// 바코드 스캔을 붙이려면 카메라 권한과 인식 라이브러리가 필요하다.
import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Search, Sparkles, Palette, Leaf } from 'lucide-react';
import { ScreenWrapper } from '../components/Layout';
import type { Screen, Book, LoanWithBook } from '../types';
import type { RoomInfo } from '../shelfMap';

export const HomeScreen = ({
  userName,
  loans,
  selectBook,
  onSearch,
  onNewBooks,
  onExhibits,
  exhibitCount,
  exhibitName,
  setScreen,
  rooms,
  onPickRoom,
  newBooksSince,
}: {
  userName: string;
  loans: LoanWithBook[];
  selectBook: (b: Book) => void;
  onSearch: (query: string) => void;
  onNewBooks: () => void;
  onExhibits: () => void;
  exhibitCount: number;
  exhibitName?: string;
  setScreen: (s: Screen) => void;
  rooms: RoomInfo[];
  onPickRoom: (room: string) => void;
  newBooksSince: string;
}) => {
  const [searchValue, setSearchValue] = useState('');

  const borrowingCount = loans.filter((l) => !l.isOverdue).length;
  const overdueCount = loans.filter((l) => l.isOverdue).length;

  const submit = () => {
    if (searchValue.trim()) onSearch(searchValue.trim());
  };

  return (
    <ScreenWrapper>
      {/* 1. 인사 + 나의 대출 현황 — 하나의 면 */}
      <motion.div
        whileTap={{ scale: 0.985 }}
        onClick={() => setScreen('my-loans')}
        className="relative overflow-hidden cursor-pointer mt-2 mb-5"
        style={{ background: '#e9eedb', borderRadius: 26, padding: '24px 24px 22px' }}
      >
        <Leaf
          size={190}
          strokeWidth={1}
          className="absolute pointer-events-none"
          style={{ right: -56, top: -42, color: '#ffffff', opacity: 0.38 }}
        />
        <div className="relative">
          <h1 className="text-2xl font-black" style={{ color: '#2f3a22', letterSpacing: '-0.5px' }}>
            반가워요, {userName}님
          </h1>
          <p className="text-[13px] mt-1" style={{ color: '#5c6650' }}>
            지혜의 숲에서 당신을 기다리고 있어요.
          </p>

          <div className="flex gap-2.5 mt-5">
            <div className="flex-1 bg-white flex items-baseline gap-2" style={{ borderRadius: 16, padding: '13px 16px' }}>
              <span className="text-2xl font-black leading-none" style={{ color: '#476500' }}>{borrowingCount}</span>
              <span className="text-[11px] font-bold" style={{ color: '#6b7360' }}>대출 중</span>
            </div>
            <div className="flex-1 bg-white flex items-baseline gap-2" style={{ borderRadius: 16, padding: '13px 16px' }}>
              <span
                className="text-2xl font-black leading-none"
                style={{ color: overdueCount > 0 ? '#b3261e' : '#1a1c16' }}
              >
                {overdueCount}
              </span>
              <span className="text-[11px] font-bold" style={{ color: '#6b7360' }}>연체</span>
            </div>
          </div>
        </div>
      </motion.div>

      {/* 2. 검색 바 */}
      <div className="relative mb-6">
        <input
          type="text"
          value={searchValue}
          onChange={(e) => setSearchValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
          placeholder="제목, 저자, 출판사 등 검색"
          className="w-full bg-white border-0 text-base font-medium"
          style={{
            borderRadius: 20,
            padding: '18px 62px 18px 20px',
            color: '#1a1c16',
            boxShadow: '0 1px 3px rgba(60,70,40,.08)',
          }}
        />
        <button
          onClick={submit}
          aria-label="검색"
          className="absolute right-2 top-2 w-11 h-11 flex items-center justify-center text-white active:scale-90 transition-all"
          style={{ background: '#476500', borderRadius: 15 }}
        >
          <Search size={19} />
        </button>
      </div>

      {/* 3. 지금 전시 중 — 전시가 없는 기간에는 아예 보이지 않는다 */}
      {exhibitCount > 0 && (
        <div className="flex justify-center mb-3">
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={onExhibits}
            className="flex items-center gap-2 text-sm font-bold py-2 px-4 rounded-full transition-all"
            style={{ color: '#6f8a2e', background: '#eef3dd' }}
          >
            <Palette size={14} />
            <span>
              {exhibitName ? `${exhibitName} · ` : ''}
              2호집지하에 {exhibitCount}권 전시 중
            </span>
          </motion.button>
        </div>
      )}

      {/* 4. 새로 들어온 도서 */}
      <div className="text-center mb-7">
        <motion.button
          whileTap={{ scale: 0.95 }}
          onClick={onNewBooks}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold"
          style={{ color: '#476500' }}
        >
          <Sparkles size={14} />
          <span>새로 들어온 도서를 확인해보세요.</span>
        </motion.button>
        <div className="text-[10px] mt-1" style={{ color: '#9aa08c' }}>{newBooksSince}</div>
      </div>

      {/* 5. 서가에서 찾기 */}
      {rooms.length > 0 && (
        <div>
          <div
            className="text-xs font-black text-center mb-2.5"
            style={{ color: '#8a8f7e', letterSpacing: '1px' }}
          >
            서가에서 찾기
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {rooms.map((r) => (
              <motion.button
                key={r.name}
                whileTap={{ scale: 0.96 }}
                onClick={() => onPickRoom(r.name)}
                className="text-left"
                style={{ background: '#f1f0e1', borderRadius: 18, padding: '14px 16px' }}
              >
                <div className="text-[14px] font-black truncate" style={{ color: '#3b4a2a', letterSpacing: '-0.3px' }}>
                  {r.name}
                </div>
                <div className="text-[11px] font-bold mt-1 truncate" style={{ color: '#8a9079' }}>
                  {r.shelves.map((s) => s.name).join(' · ')}
                </div>
              </motion.button>
            ))}
          </div>
        </div>
      )}
    </ScreenWrapper>
  );
};
