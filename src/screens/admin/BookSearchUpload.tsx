// 도서 업로드 — 제목/저자/ISBN 검색 → 카카오 Books API로 도서 정보 조회 → 서가 배치 입력 → 구글 시트에 저장.
import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { Search, BookOpen, MapPin, Check, ChevronRight, Camera, ArrowLeft } from 'lucide-react';
import { toastApi } from '../../toast';
import { authFetch } from '../../authFetch';
import { ROOMS, SHELF_OPTIONS, ROW_OPTIONS, COL_OPTIONS } from './bookLocations';
import { GenreSelect } from './GenreSelect';

type BookResult = {
  title: string;
  author: string;
  publisher: string;
  cover: string;
  isbn: string;
  description?: string;
};

// 카카오 Books는 한 번에 최대 50건을 준다. 10건만 받으면 제목이 흔한 책은 원하는 판본이
// 영영 안 나온다 — '아버지'는 3천여 건, '세월'은 1200여 건이라 상위 10건에 못 든다.
const KAKAO_SIZE = 50;

async function fetchBooks(
  apiKey: string,
  target: 'title' | 'person' | 'isbn',
  q: string,
  pages = 1,
): Promise<BookResult[]> {
  const out: BookResult[] = [];
  for (let page = 1; page <= pages; page++) {
    const res = await fetch(
      `https://dapi.kakao.com/v3/search/book?target=${target}&query=${encodeURIComponent(q)}&size=${KAKAO_SIZE}&page=${page}`,
      { headers: { Authorization: `KakaoAK ${apiKey}` } },
    );
    if (!res.ok) break;
    const data = await res.json();
    for (const doc of data.documents || []) {
      out.push({
        title: doc.title,
        author: doc.authors.join(', '),
        publisher: doc.publisher,
        cover: doc.thumbnail,
        isbn: doc.isbn.split(' ')[0],
        description: doc.contents,
      });
    }
    if (data.meta?.is_end) break;
  }
  return out;
}

// 제목·저자·출판사를 한 덩어리로 — 낱말 대조와 좁히기에 함께 쓴다.
const haystack = (b: BookResult) => `${b.title} ${b.author} ${b.publisher}`.toLowerCase();

export const BookSearchUpload = ({ onBack }: { onBack: () => void }) => {
  const [query, setQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [results, setResults] = useState<BookResult[]>([]);
  const [selectedBook, setSelectedBook] = useState<BookResult | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [filter, setFilter] = useState('');

  // 50건이 한꺼번에 나오므로 출판사나 저자로 좁혀 보는 칸을 따로 둔다.
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? results.filter((b) => haystack(b).includes(f)) : results;
  }, [results, filter]);

  // 서가 배치 폼
  const [room, setRoom] = useState(ROOMS[0]);
  const [shelf, setShelf] = useState('');
  const [row, setRow] = useState('');
  const [col, setCol] = useState('');
  const [genre, setGenre] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setShelf('');
    setRow('');
    setCol('');
  }, [room]);

  const searchKakao = async () => {
    const apiKey = import.meta.env.VITE_KAKAO_API_KEY;
    const q = query.trim();
    if (!q) return;

    if (!apiKey || apiKey === 'YOUR_KAKAO_API_KEY') {
      toastApi.error('카카오 API 키가 설정되지 않았습니다. (VITE_KAKAO_API_KEY)');
      return;
    }

    setIsSearching(true);
    setHasSearched(true);
    setResults([]);
    setFilter('');
    try {
      // 숫자만 적으면 바코드로 보고 그 판본 하나를 바로 찾는다.
      if (/^\d[\d-]{8,}$/.test(q)) {
        setResults(await fetchBooks(apiKey, 'isbn', q.replace(/-/g, '')));
        return;
      }

      // 제목 검색만 돌리면 저자를 같이 적었을 때 0건이 된다('구운몽 김구용' 같은 제목은 없으니).
      // 제목·저자 양쪽으로 찾아 합친다.
      // 제목 검색은 세 쪽(150건)까지 받는다. '세월'(1200여 건)처럼 흔한 제목은
      // 찾는 판본이 첫 50건 밖에 있는 일이 흔하다.
      const tokens = q.split(/\s+/).filter(Boolean);
      const calls = [fetchBooks(apiKey, 'title', q, 3), fetchBooks(apiKey, 'person', q)];

      // '김형경 세월'처럼 저자와 제목을 섞어 적으면 통째로는 어느 쪽에도 안 걸린다.
      // 어느 낱말이 저자인지 알 수 없으니 낱말마다 제목·저자 양쪽으로 찾아 두고,
      // 아래에서 적은 낱말이 다 들어간 책만 남긴다.
      if (tokens.length > 1) {
        for (const t of tokens.slice(0, 3)) {
          calls.push(fetchBooks(apiKey, 'title', t, 2), fetchBooks(apiKey, 'person', t));
        }
      }

      const seen = new Set<string>();
      const merged: BookResult[] = [];
      for (const b of (await Promise.all(calls)).flat()) {
        const key = b.isbn || `${b.title}|${b.publisher}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(b);
      }

      // 낱말을 여럿 적었다면 그게 다 들어간 책만 보여준다. 하나도 없으면 합친 결과를 그대로.
      const lowered = tokens.map((t) => t.toLowerCase());
      const narrowed = lowered.length > 1 ? merged.filter((b) => lowered.every((t) => haystack(b).includes(t))) : [];
      setResults(narrowed.length > 0 ? narrowed : merged);
    } catch {
      toastApi.error('검색 중 오류가 발생했습니다.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleSave = async () => {
    if (!selectedBook || !shelf || !row || !col) {
      toastApi.error('서가, 행, 열을 모두 선택해 주세요.');
      return;
    }
    setIsSaving(true);
    try {
      const res = await authFetch('/api/books/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedBook.title,
          author: selectedBook.author,
          publisher: selectedBook.publisher,
          genre: genre.trim() || '일반',
          isbn: selectedBook.isbn,
          cover: selectedBook.cover,
          room,
          shelf: shelf.trim(),
          row: row.trim(),
          col: col.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        toastApi.success(`'${selectedBook.title}' 도서가 추가되었습니다. (${data.bookId})`);
        setSelectedBook(null);
        setQuery('');
        setResults([]);
        setHasSearched(false);
        setShelf('');
        setRow('');
        setCol('');
        setGenre('');
      } else {
        toastApi.error(data.error || '저장 중 오류가 발생했습니다.');
      }
    } catch {
      toastApi.error('서버와 통신 중 오류가 발생했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  // ── 2단계: 서가 배치 폼 ──
  if (selectedBook) {
    return (
      <div className="flex flex-col flex-1 overflow-hidden pt-12">
        {/* 고정 헤더 */}
        <div className="shrink-0 px-6 pt-3 pb-3 bg-[#fafaed] border-b border-[#e2e3d6]/30">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSelectedBook(null)}
              className="p-1.5 -ml-1 text-primary/60 rounded-lg active:bg-primary/10 transition-all"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="p-1.5 bg-primary/10 rounded-xl text-primary flex-shrink-0">
              <MapPin size={15} />
            </div>
            <h2 className="text-base font-black text-onSurface tracking-tight">서가 배치</h2>
          </div>
        </div>

        {/* 스크롤 영역 */}
        <div className="flex-1 min-h-0 overflow-y-scroll px-6 pb-24 pt-4">
          {/* 선택한 도서 미리보기 */}
          <div className="flex gap-3 bg-white p-4 rounded-2xl mb-6 border border-[#e2e3d6]/30 shadow-sm">
            {selectedBook.cover ? (
              <img src={selectedBook.cover} className="w-14 h-[72px] rounded-xl object-cover flex-shrink-0" alt={selectedBook.title} />
            ) : (
              <div className="w-14 h-[72px] rounded-xl bg-[#e6eacb] flex items-center justify-center flex-shrink-0">
                <BookOpen size={20} className="text-primary/40" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="font-black text-onSurface text-sm leading-snug">{selectedBook.title}</p>
              <p className="text-xs text-onSurfaceVariant mt-0.5">{selectedBook.author}</p>
              <p className="text-[11px] text-onSurfaceVariant/60">{selectedBook.publisher}</p>
              {selectedBook.isbn && (
                <p className="text-[10px] text-primary/60 font-bold mt-1">ISBN {selectedBook.isbn}</p>
              )}
            </div>
          </div>

          {/* 배치 폼 */}
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">열람실</label>
              <div className="grid grid-cols-3 gap-2">
                {ROOMS.map((r) => (
                  <button
                    key={r}
                    onClick={() => setRoom(r)}
                    className={`py-3 px-1 rounded-xl text-[13px] font-black whitespace-nowrap transition-all active:scale-95 ${
                      room === r
                        ? 'bg-primary text-white shadow-md shadow-primary/20'
                        : 'bg-[#e6eacb] text-primary'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">서가</label>
                <select
                  value={shelf}
                  onChange={(e) => setShelf(e.target.value)}
                  className="w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3.5 px-3 text-base font-medium font-mono focus:ring-2 focus:ring-primary/20 transition-all appearance-none"
                >
                  <option value="">선택</option>
                  {SHELF_OPTIONS[room].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">행</label>
                <select
                  value={row}
                  onChange={(e) => setRow(e.target.value)}
                  className="w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3.5 px-3 text-base font-medium focus:ring-2 focus:ring-primary/20 transition-all appearance-none"
                >
                  <option value="">선택</option>
                  {ROW_OPTIONS[room].map((n) => (
                    <option key={n} value={String(n)}>{n}행</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">열</label>
                <select
                  value={col}
                  onChange={(e) => setCol(e.target.value)}
                  className="w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3.5 px-3 text-base font-medium focus:ring-2 focus:ring-primary/20 transition-all appearance-none"
                >
                  <option value="">선택</option>
                  {COL_OPTIONS[room].map((n) => (
                    <option key={n} value={String(n)}>{n}열</option>
                  ))}
                </select>
              </div>
            </div>

            <GenreSelect value={genre} onChange={setGenre} label="장르 (선택)" />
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
                구글 시트에 저장
              </>
            )}
          </motion.button>
        </div>
      </div>
    );
  }

  // ── 1단계: 도서 검색 ──
  return (
    <div className="flex flex-col flex-1 overflow-hidden pt-12">
      {/* 고정 헤더 */}
      <div className="shrink-0 px-6 pt-3 pb-3 bg-[#fafaed] border-b border-[#e2e3d6]/30">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-primary/10 rounded-xl text-primary flex-shrink-0">
            <BookOpen size={15} />
          </div>
          <h2 className="text-base font-black text-onSurface tracking-tight">도서 업로드</h2>
        </div>
      </div>

      {/* 스크롤 영역 */}
      <div className="flex-1 min-h-0 overflow-y-scroll px-6 pb-24 pt-4">
        {/* 검색 입력 */}
        <div className="relative mb-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchKakao()}
            placeholder="제목, 저자 또는 ISBN으로 검색"
            className="w-full bg-white border border-[#e2e3d6]/60 rounded-2xl py-4 pl-5 pr-24 text-base font-medium focus:ring-2 focus:ring-primary/20 transition-all"
          />
          <div className="absolute right-3 top-1/2 -translate-y-1/2 flex gap-1.5">
            <label className="w-9 h-9 flex items-center justify-center bg-[#e6eacb] text-primary rounded-xl cursor-pointer active:scale-90 transition-all" title="카메라로 촬영">
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) toastApi.info('사진 촬영 후 제목을 직접 입력해 주세요.');
                }}
              />
              <Camera size={16} />
            </label>
            <button
              onClick={searchKakao}
              disabled={isSearching}
              className="w-9 h-9 flex items-center justify-center bg-primary text-white rounded-xl shadow-md shadow-primary/20 active:scale-90 transition-all disabled:opacity-50"
            >
              {isSearching ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <Search size={16} />
              )}
            </button>
          </div>
        </div>
        <p className="text-[11px] text-onSurfaceVariant/50 font-medium px-1 mb-5 leading-relaxed">
          제목과 저자를 같이 적어도 됩니다. 판본이 많은 책은 뒤표지 바코드 숫자를 넣으면 그 책이 바로 나옵니다.
        </p>

        {/* 결과 좁히기 — 흔한 제목은 50건이 한꺼번에 나온다 */}
        {results.length > 0 && (
          <div className="mb-4">
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="출판사나 저자로 좁히기 (예: 민음사)"
              className="w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3 px-4 text-sm font-medium focus:ring-2 focus:ring-primary/20 transition-all"
            />
            <p className="text-[11px] text-onSurfaceVariant/50 font-bold px-1 mt-1.5">
              {filter.trim() ? `${results.length}건 중 ${shown.length}건` : `${results.length}건`}
            </p>
          </div>
        )}

        {/* 검색 결과 */}
        {hasSearched && !isSearching && results.length === 0 && (
          <div className="text-center py-12">
            <BookOpen size={36} className="text-onSurfaceVariant/20 mx-auto mb-3" />
            <p className="text-sm font-bold text-onSurfaceVariant/50">검색 결과가 없습니다.</p>
            <p className="text-xs text-onSurfaceVariant/40 mt-1">다른 제목이나 바코드 숫자를 입력해 보세요.</p>
          </div>
        )}

        {results.length > 0 && shown.length === 0 && (
          <div className="text-center py-12">
            <BookOpen size={36} className="text-onSurfaceVariant/20 mx-auto mb-3" />
            <p className="text-sm font-bold text-onSurfaceVariant/50">좁히기에 걸리는 책이 없습니다.</p>
            <p className="text-xs text-onSurfaceVariant/40 mt-1">좁히기 칸을 비우면 {results.length}건을 모두 볼 수 있습니다.</p>
          </div>
        )}

        <div className="space-y-2.5">
          {shown.map((book, i) => (
            <motion.button
              key={book.isbn || `${book.title}-${book.publisher}-${i}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.04 }}
              onClick={() => setSelectedBook(book)}
              className="w-full flex items-center gap-3 bg-white p-4 rounded-2xl border border-[#e2e3d6]/30 shadow-sm text-left active:scale-[0.98] transition-all"
            >
              {book.cover ? (
                <img src={book.cover} className="w-12 h-[60px] rounded-lg object-cover flex-shrink-0" alt={book.title} />
              ) : (
                <div className="w-12 h-[60px] rounded-lg bg-[#e6eacb] flex items-center justify-center flex-shrink-0">
                  <BookOpen size={18} className="text-primary/30" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="font-black text-onSurface text-sm leading-snug line-clamp-2">{book.title}</p>
                <p className="text-xs text-onSurfaceVariant mt-0.5 truncate">{book.author}</p>
                <p className="text-[11px] text-onSurfaceVariant/60 truncate">{book.publisher}</p>
              </div>
              <ChevronRight size={16} className="text-onSurfaceVariant/30 flex-shrink-0" />
            </motion.button>
          ))}
        </div>
      </div>
    </div>
  );
};
