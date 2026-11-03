// 도서 수정 — 제목/저자/도서코드로 검색 → 장르, 서가·행·열, 열람실을 고쳐 구글 시트에 반영.
// 서가를 재정리하면서 기존 책을 옮겨야 할 때 쓰는 화면. 열람실을 옮기면 도서코드가 새로 발급되고
// 대출 기록(loans)의 bookId도 서버가 함께 고친다.
import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Search, BookOpen, Pencil, Check, ChevronRight, ArrowLeft, TriangleAlert } from 'lucide-react';
import { toastApi } from '../../toast';
import { authFetch } from '../../authFetch';
import type { Book } from '../../types';
import { ROOMS, SHELF_OPTIONS, ROW_OPTIONS, COL_OPTIONS, withCurrent } from './bookLocations';
import { GenreSelect } from './GenreSelect';

// 시트가 비어 있으면 동기화 단계에서 '-'나 '미상' 같은 표시값이 붙는다. 폼에서는 빈칸으로 보여준다.
const blankIfPlaceholder = (v: string, placeholder?: string) => {
  const s = String(v || '').trim();
  if (!s || s === '-' || (placeholder && s === placeholder)) return '';
  return s;
};

const selectClass =
  'w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3.5 px-3 text-base font-medium focus:ring-2 focus:ring-primary/20 transition-all appearance-none';
const inputClass =
  'w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3.5 px-4 text-base font-medium font-korean focus:ring-2 focus:ring-primary/20 transition-all';

export const BookEdit = ({ onBack }: { onBack: () => void }) => {
  const [books, setBooks] = useState<Book[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Book | null>(null);

  // 수정 폼
  const [room, setRoom] = useState('');
  const [shelf, setShelf] = useState('');
  const [row, setRow] = useState('');
  const [col, setCol] = useState('');
  const [genre, setGenre] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [publisher, setPublisher] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const loadBooks = async (resync = false) => {
    setIsLoading(true);
    try {
      if (resync) await authFetch('/api/books/sync', { method: 'POST' });
      const res = await fetch('/api/books');
      const data = await res.json();
      if (Array.isArray(data)) setBooks(data);
    } catch {
      toastApi.error('도서 목록을 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadBooks();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return books
      .filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.id.toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [books, query]);

  const openBook = (b: Book) => {
    setSelected(b);
    setRoom(b.location.room);
    setShelf(blankIfPlaceholder(b.location.shelf));
    setRow(blankIfPlaceholder(b.location.row));
    setCol(blankIfPlaceholder(b.location.col));
    setGenre(blankIfPlaceholder(b.genre, '일반'));
    setTitle(b.title);
    setAuthor(blankIfPlaceholder(b.author, '저자 미상'));
    setPublisher(blankIfPlaceholder(b.publisher, '출판사 미상'));
  };

  // 열람실을 바꾸면 서가/행/열 선택지도 바뀌므로 범위를 벗어난 값은 비운다.
  const changeRoom = (next: string) => {
    setRoom(next);
    if (!withCurrent(SHELF_OPTIONS[next], '').includes(shelf)) setShelf('');
    if (!withCurrent(ROW_OPTIONS[next], '').includes(row)) setRow('');
    if (!withCurrent(COL_OPTIONS[next], '').includes(col)) setCol('');
  };

  const handleSave = async () => {
    if (!selected) return;
    if (!shelf || !row || !col) {
      toastApi.error('서가, 행, 열을 모두 선택해 주세요.');
      return;
    }
    if (!title.trim()) {
      toastApi.error('제목은 비울 수 없습니다.');
      return;
    }

    // 바뀐 필드만 보낸다 — '저자 미상'처럼 화면에만 붙는 표시값이 시트에 덮어써지지 않도록.
    const patch: Record<string, string> = {};
    if (title.trim() !== selected.title) patch.title = title.trim();
    if (author.trim() !== blankIfPlaceholder(selected.author, '저자 미상')) patch.author = author.trim();
    if (publisher.trim() !== blankIfPlaceholder(selected.publisher, '출판사 미상')) patch.publisher = publisher.trim();
    if (genre.trim() !== blankIfPlaceholder(selected.genre, '일반')) patch.genre = genre.trim();
    if (shelf !== blankIfPlaceholder(selected.location.shelf)) patch.shelf = shelf;
    if (row !== blankIfPlaceholder(selected.location.row)) patch.row = row;
    if (col !== blankIfPlaceholder(selected.location.col)) patch.col = col;
    if (room !== selected.location.room) patch.room = room;

    if (Object.keys(patch).length === 0) {
      toastApi.info('바뀐 내용이 없습니다.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await authFetch(`/api/books/${encodeURIComponent(selected.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        toastApi.error(data.error || '수정 중 오류가 발생했습니다.');
        return;
      }
      if (data.movedRoom) {
        const loanNote = data.loansFixed ? ` · 대출 기록 ${data.loansFixed}건 연결됨` : '';
        toastApi.success(`${title.trim()} → ${data.room} (도서코드 ${selected.id} → ${data.bookId})${loanNote}`);
      } else {
        toastApi.success(`${title.trim()} 수정 완료`);
      }
      setSelected(null);
      await loadBooks(true);
    } catch {
      toastApi.error('서버와 통신 중 오류가 발생했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  // ── 2단계: 수정 폼 ──
  if (selected) {
    const movingRoom = room !== selected.location.room;
    const roomChoices = withCurrent(ROOMS, selected.location.room);

    return (
      <div className="flex flex-col flex-1 overflow-hidden pt-12">
        <div className="shrink-0 px-6 pt-3 pb-3 bg-[#fafaed] border-b border-[#e2e3d6]/30">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSelected(null)}
              className="p-1.5 -ml-1 text-primary/60 rounded-lg active:bg-primary/10 transition-all"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="p-1.5 bg-primary/10 rounded-xl text-primary flex-shrink-0">
              <Pencil size={15} />
            </div>
            <h2 className="text-base font-black text-onSurface tracking-tight">도서 수정</h2>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-scroll px-6 pb-24 pt-4">
          {/* 지금 시트에 들어 있는 상태 */}
          <div className="flex gap-3 bg-white p-4 rounded-2xl mb-6 border border-[#e2e3d6]/30 shadow-sm">
            {selected.cover ? (
              <img
                src={selected.cover}
                className="w-14 h-[72px] rounded-xl object-cover flex-shrink-0"
                alt={selected.title}
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-14 h-[72px] rounded-xl bg-[#e6eacb] flex items-center justify-center flex-shrink-0">
                <BookOpen size={20} className="text-primary/40" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="font-black text-onSurface text-sm leading-snug">{selected.title}</p>
              <p className="text-xs text-onSurfaceVariant mt-0.5">{selected.author}</p>
              <p className="text-[11px] text-primary/70 font-bold mt-1">
                {selected.id} · {selected.location.room} {selected.location.shelf}
                {selected.location.row}-{selected.location.col}
              </p>
              {selected.status === 'borrowed' && (
                <p className="text-[10px] font-black text-[#af7c73] mt-1">현재 대출 중</p>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">열람실</label>
              <div className="grid grid-cols-3 gap-2">
                {roomChoices.map((r) => (
                  <button
                    key={r}
                    onClick={() => changeRoom(r)}
                    className={`py-3 px-1 rounded-xl text-[13px] font-black whitespace-nowrap transition-all active:scale-95 ${
                      room === r ? 'bg-primary text-white shadow-md shadow-primary/20' : 'bg-[#e6eacb] text-primary'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            {movingRoom && (
              <div className="flex gap-2.5 bg-[#fcf8f7] border border-[#e2c1bb] rounded-xl p-3.5">
                <TriangleAlert size={16} className="text-[#af7c73] flex-shrink-0 mt-0.5" />
                <div className="text-[11px] font-bold text-[#7a4f47] leading-relaxed">
                  열람실마다 도서코드 체계가 달라서 <span className="font-black">{selected.id}</span> 대신 새 코드가
                  발급됩니다. 이 책의 대출 기록은 서버가 새 코드로 자동 연결합니다.
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">서가</label>
                <select value={shelf} onChange={(e) => setShelf(e.target.value)} className={`${selectClass} font-mono`}>
                  <option value="">선택</option>
                  {withCurrent(SHELF_OPTIONS[room], shelf).map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">행</label>
                <select value={row} onChange={(e) => setRow(e.target.value)} className={selectClass}>
                  <option value="">선택</option>
                  {withCurrent(ROW_OPTIONS[room], row).map((n) => (
                    <option key={n} value={n}>{n}행</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">열</label>
                <select value={col} onChange={(e) => setCol(e.target.value)} className={selectClass}>
                  <option value="">선택</option>
                  {withCurrent(COL_OPTIONS[room], col).map((n) => (
                    <option key={n} value={n}>{n}열</option>
                  ))}
                </select>
              </div>
            </div>

            <GenreSelect value={genre} onChange={setGenre} />

            <details className="bg-white border border-[#e2e3d6]/60 rounded-xl overflow-hidden">
              <summary className="px-4 py-3.5 text-xs font-black text-onSurfaceVariant cursor-pointer select-none">
                제목 · 저자 · 출판사 고치기
              </summary>
              <div className="px-4 pb-4 space-y-3 border-t border-[#e2e3d6]/40 pt-3">
                <div>
                  <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">제목</label>
                  <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">저자</label>
                  <input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">출판사</label>
                  <input
                    type="text"
                    value={publisher}
                    onChange={(e) => setPublisher(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
            </details>
          </div>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={handleSave}
            disabled={isSaving}
            className="w-full mt-8 bg-primary text-white font-black py-4 rounded-2xl shadow-lg shadow-primary/20 flex items-center justify-center gap-2 active:opacity-90 transition-all disabled:opacity-50"
          >
            {isSaving ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Check size={18} />
                구글 시트에 반영
              </>
            )}
          </motion.button>
        </div>
      </div>
    );
  }

  // ── 1단계: 수정할 도서 찾기 ──
  return (
    <div className="flex flex-col flex-1 overflow-hidden pt-12">
      <div className="shrink-0 px-6 pt-3 pb-3 bg-[#fafaed] border-b border-[#e2e3d6]/30">
        <div className="flex items-center gap-2">
          <button
            onClick={onBack}
            className="p-1.5 -ml-1 text-primary/60 rounded-lg active:bg-primary/10 transition-all"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="p-1.5 bg-primary/10 rounded-xl text-primary flex-shrink-0">
            <Pencil size={15} />
          </div>
          <h2 className="text-base font-black text-onSurface tracking-tight">도서 수정</h2>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-scroll px-6 pb-24 pt-4">
        <div className="relative mb-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="제목, 저자 또는 도서코드로 검색"
            className="w-full bg-white border border-[#e2e3d6]/60 rounded-2xl py-4 pl-5 pr-14 text-base font-medium focus:ring-2 focus:ring-primary/20 transition-all"
          />
          <div className="absolute right-4 top-1/2 -translate-y-1/2 text-primary/40">
            <Search size={18} />
          </div>
        </div>
        <p className="text-[11px] text-onSurfaceVariant/50 font-medium px-1 mb-5">
          {isLoading ? '도서 목록을 불러오는 중…' : `등록된 도서 ${books.length.toLocaleString()}권에서 찾습니다.`}
        </p>

        {!isLoading && query.trim() && results.length === 0 && (
          <div className="text-center py-12">
            <BookOpen size={36} className="text-onSurfaceVariant/20 mx-auto mb-3" />
            <p className="text-sm font-bold text-onSurfaceVariant/50">검색 결과가 없습니다.</p>
          </div>
        )}

        <div className="space-y-2.5">
          {results.map((b, i) => (
            <motion.button
              key={b.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.03 }}
              onClick={() => openBook(b)}
              className="w-full flex items-center gap-3 bg-white p-4 rounded-2xl border border-[#e2e3d6]/30 shadow-sm text-left active:scale-[0.98] transition-all"
            >
              {b.cover ? (
                <img
                  src={b.cover}
                  className="w-12 h-[60px] rounded-lg object-cover flex-shrink-0"
                  alt={b.title}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-12 h-[60px] rounded-lg bg-[#e6eacb] flex items-center justify-center flex-shrink-0">
                  <BookOpen size={18} className="text-primary/30" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="font-black text-onSurface text-sm leading-snug line-clamp-2">{b.title}</p>
                <p className="text-xs text-onSurfaceVariant mt-0.5 truncate">{b.author}</p>
                <p className="text-[11px] text-primary/70 font-bold truncate">
                  {b.id} · {b.location.room} {b.location.shelf}
                  {b.location.row}-{b.location.col} · {b.genre}
                </p>
              </div>
              <ChevronRight size={16} className="text-onSurfaceVariant/30 flex-shrink-0" />
            </motion.button>
          ))}
        </div>
      </div>
    </div>
  );
};
