/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { AlertCircle, Sprout } from 'lucide-react';
import { toastApi } from './toast';
import { motion, AnimatePresence } from 'motion/react';
import type { Screen, Book, Loan } from './types';
import { BottomNav, Header } from './components/Layout';
import { LoginScreen } from './screens/LoginScreen';
import { SignupScreen } from './screens/SignupScreen';
import { HomeScreen } from './screens/HomeScreen';
import { SearchResultsScreen } from './screens/SearchResultsScreen';
import { BookDetailScreen } from './screens/BookDetailScreen';
import { MyLoansScreen } from './screens/MyLoansScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { AdminDashboard } from './screens/admin/AdminDashboard';
import { ShelfBrowseScreen } from './screens/ShelfBrowseScreen';
import { ShelfSectionScreen } from './screens/ShelfSectionScreen';
import { buildRooms } from './shelfMap';
import { authFetch, setAuthToken } from './authFetch';
import { LOAN_DAYS, addDays } from './loanPolicy';

// --- Main App Component ---

export default function App() {
  const [screen, setScreen] = useState<Screen>('login');
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [isAutoLogging, setIsAutoLogging] = useState(true);

  // 앱 시작 시 저장된 인증 정보로 자동 로그인 시도
  useEffect(() => {
    const tryAutoLogin = async () => {
      // 이전 방식으로 저장된 캐시 정리
      localStorage.removeItem('currentUser');

      const stored = localStorage.getItem('autologin_creds');
      if (!stored) { setIsAutoLogging(false); return; }

      try {
        const { name, password } = JSON.parse(stored);
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, password }),
        });
        if (res.ok) {
          const { token, ...user } = await res.json();
          setAuthToken(token);
          setCurrentUser(user);
          setScreen('home');
        } else {
          // 인증 실패 시 저장된 정보 삭제
          localStorage.removeItem('autologin_creds');
          setAuthToken(null);
        }
      } catch {
        // 네트워크 오류 시 로그인 화면으로
      } finally {
        setIsAutoLogging(false);
      }
    };
    tryAutoLogin();
  }, []);

  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Book[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [loans, setLoans] = useState<(Loan & { book: Book })[]>([]);
  const [profileImage, setProfileImage] = useState("https://picsum.photos/seed/reader/200/200");
  const [adminBackFn, setAdminBackFn] = useState<(() => void) | null>(null);

  // 서가 둘러보기 — 어느 열람실을 보고 있는지, 칸을 열었다면 어느 칸인지.
  const [shelfRoom, setShelfRoom] = useState<string>('');
  // 고른 서가 탭. 빈 문자열이면 그 열람실의 첫 서가.
  // 둘러보기 화면에 두면 칸을 열었다 뒤로 왔을 때 언마운트되며 사라진다.
  const [shelfName, setShelfName] = useState<string>('');
  const [shelfCell, setShelfCell] = useState<{ shelf: string; row: string; col: string } | null>(null);

  React.useEffect(() => {
    if (currentUser?.profileImage) {
      setProfileImage(currentUser.profileImage);
    }
  }, [currentUser]);

  const fetchLoans = async () => {
    if (!currentUser) return;
    try {
      const [loansRes, booksRes] = await Promise.all([
        authFetch(`/api/loans/${currentUser.id}`),
        fetch('/api/books'),
      ]);
      const [data, freshBooks] = await Promise.all([loansRes.json(), booksRes.json()]);

      if (freshBooks?.length) setBooks(freshBooks);
      const booksForJoin: Book[] = freshBooks?.length ? freshBooks : books;

      const joinedLoans = data.map((l: any) => {
        const foundBook = booksForJoin.find((b: Book) => b.id === l.bookId);
        return {
          ...l,
          book: foundBook || {
            id: l.bookId,
            title: l.bookTitle || '정보 없음',
            author: '알 수 없음',
            cover: 'https://picsum.photos/seed/unknown/400/600',
            publisher: '-',
            genre: '-',
            status: 'borrowed',
            location: { room: '대출 중', shelf: '-', row: '-', col: '-' }
          }
        };
      });
      setLoans(joinedLoans);
    } catch (err) {
      console.error('Failed to fetch loans:', err);
    }
  };

  const fetchBooks = async () => {
    try {
      const res = await fetch('/api/books');
      const data = await res.json();
      if (data && data.length > 0) {
        setBooks(data);
      }
    } catch (err) {
      console.error('Failed to load books:', err);
    }
  };

  // 데이터 불러오기
  React.useEffect(() => {
    fetchBooks();
  }, []);

  // 인증 가드 - currentUser 변경 시에만 실행
  React.useEffect(() => {
    if (currentUser && (screen === 'login' || screen === 'signup')) {
      setScreen('home');
    }
    if (!currentUser && screen !== 'login' && screen !== 'signup') {
      setScreen('login');
    }
  }, [currentUser]);

  // 초기 데이터 로드 (사용자 변경 시에만)
  React.useEffect(() => {
    if (currentUser) {
      fetchLoans();
    }
  }, [currentUser]);

  // 데이터 저장 함수
  const saveBooksToServer = async (newBooks: Book[]) => {
    try {
      await fetch('/api/books', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newBooks)
      });
    } catch (err) {
      console.error('Failed to save books:', err);
    }
  };

  // === 위치(서가/행/열) 쿼리 파서 ===
  // 서가 이름은 장서에 실제로 들어 있는 값에서 뽑아 쓴다.
  // 전에는 [a-g]로 박혀 있어서 J서가(2호집301호)와 오늘제주의 거실·안방이
  // 위치 검색에서 빠졌다. 그렇다고 [a-z]로 넓히면 "t" 같은 한 글자 제목
  // 검색이 위치 검색에 가로채인다.
  // 전시 중인 책의 서가는 '전시' 탭의 자리 열이 정하므로 그 값도 여기 섞인다.
  const shelfNames = useMemo(() => {
    const names = new Set<string>();
    for (const b of books) {
      const s = String(b.location?.shelf || '').trim().toLowerCase();
      if (s && s !== '-') names.add(s);
    }
    // 긴 이름을 먼저 두어 '거실'이 '거'보다 먼저 걸리게 한다.
    return [...names].sort((a, b) => b.length - a.length);
  }, [books]);

  const parseLocationQuery = (raw: string): { shelf: string; row: string | null; col: string | null } | null => {
    const t = raw.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!t || shelfNames.length === 0) return null;
    const alt = shelfNames.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    let m;
    m = t.match(new RegExp(`^(?:서가\\s*)?(${alt})(?:\\s*서가)?$`));
    if (m) return { shelf: m[1], row: null, col: null };
    m = t.match(new RegExp(`^(?:서가\\s*)?(${alt})\\s*(\\d+)\\s*행(?:\\s*(\\d+)\\s*열)?$`));
    if (m) return { shelf: m[1], row: m[2], col: m[3] || null };
    m = t.match(new RegExp(`^(?:서가\\s*)?(${alt})\\s*[-_\\s]\\s*(\\d+)(?:\\s*[-_\\s]\\s*(\\d+))?$`));
    if (m) return { shelf: m[1], row: m[2], col: m[3] || null };
    m = t.match(new RegExp(`^(${alt})(\\d)$`));
    if (m) return { shelf: m[1], row: m[2], col: null };
    return null;
  };

  // === 장르 쿼리 파서 ===
  const parseGenreQuery = (raw: string): string | null => {
    const m = raw.trim().match(/^(?:장르|genre)\s*[,:]?\s*(.+)$/i);
    if (!m) return null;
    const g = m[1].trim();
    return g.length > 0 ? g.toLowerCase() : null;
  };

  // 신착 기준일 — 홈의 안내 문구와 실제 목록이 어긋나지 않도록 한 군데서 정한다.
  const newBooksFrom = () => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d;
  };
  const newBooksSince = useMemo(() => {
    const d = newBooksFrom();
    return `${d.getMonth() + 1}월 ${d.getDate()}일 이후 등록된 책`;
  }, []);

  const handleNewBooks = () => {
    const oneMonthAgo = newBooksFrom();

    const parseDate = (s: string): Date | null => {
      if (!s) return null;
      const d = new Date(s.replace(/\./g, '-'));
      return isNaN(d.getTime()) ? null : d;
    };

    const newBooks = books.filter(b => {
      const d = parseDate(b.addedAt || '');
      return d !== null && d >= oneMonthAgo;
    });
    setSearchQuery('__NEW_BOOKS__');
    setSearchResults(newBooks);
    setScreen('search-results');
  };

  const handleShowLastAdded = (lastAddedBooks: Book[]) => {
    setSearchQuery('__LAST_ADDED__');
    setSearchResults(lastAddedBooks);
  };

  const exhibitBooks = useMemo(() => books.filter(b => b.exhibit), [books]);

  // 열람실 → 서가 → 칸. 전시 나간 책도 평소 자리로 돌려 세므로 books 전체를 넘긴다.
  const roomInfos = useMemo(() => buildRooms(books), [books]);
  const browseRoom = roomInfos.find((r) => r.name === shelfRoom) || roomInfos[0];
  const browseCell = shelfCell
    ? browseRoom?.shelves.find((s) => s.name === shelfCell.shelf)?.cells.get(`${shelfCell.row}-${shelfCell.col}`)
    : undefined;

  const openShelfRoom = (room: string) => {
    setShelfRoom(room);
    setShelfName('');
    setShelfCell(null);
    setScreen('shelf-browse');
  };

  const handleExhibits = () => {
    setSearchQuery('__EXHIBIT__');
    setSearchResults(exhibitBooks);
    setScreen('search-results');
  };

  const handleSearch = (query: string) => {
    const term = query.toLowerCase().trim();
    const loc = parseLocationQuery(query);
    const genreQuery = parseGenreQuery(query);

    // '전시'는 서가 이름이 아니라 상태다. 자리 열에 '전시대' 같은 이름을 적어 두면
    // 서가 이름으로도 걸리지만, 자리를 비워 둔 전시까지 함께 찾아 주려면 따로 봐야 한다.
    if ((term === '전시' || term === '전시중') && exhibitBooks.length > 0) {
      setSearchQuery('__EXHIBIT__');
      setSearchResults(exhibitBooks);
      setScreen('search-results');
      return;
    }

    const matchesLocation = (book: Book) => {
      if (!loc) return false;
      const shelf = book.location.shelf.toLowerCase();
      const row = String(book.location.row).trim();
      const col = String(book.location.col).trim();
      if (shelf !== loc.shelf.toLowerCase()) return false;
      if (loc.row !== null && row !== loc.row) return false;
      if (loc.col !== null && col !== loc.col) return false;
      return true;
    };

    const matchesTerm = (book: Book) =>
      book.title.toLowerCase().includes(term) ||
      book.author.toLowerCase().includes(term) ||
      book.publisher.toLowerCase().includes(term) ||
      book.location.room.toLowerCase().includes(term) ||
      book.genre.toLowerCase().includes(term);

    // 위치 검색을 먼저 보되, 해당 칸에 책이 없으면 일반 검색으로 넘긴다.
    // 서가 이름이 '안방'처럼 낱말이라 제목에도 들어갈 수 있어서,
    // 위치로 0건이면 제목·저자 쪽을 찾아 주는 편이 막다른 길이 되지 않는다.
    let filtered: Book[] = [];
    if (loc) filtered = books.filter(matchesLocation);
    if (filtered.length === 0) {
      filtered = genreQuery
        ? books.filter(book => book.genre.toLowerCase().includes(genreQuery))
        : books.filter(matchesTerm);
    }
    setSearchQuery(query);
    setSearchResults(filtered);
    setScreen('search-results');
  };

  const handleLoan = async (book: Book) => {
    if (!currentUser) return;

    if (book.status === 'borrowed') {
      toastApi.error('이미 다른 회원이 대출 중인 도서입니다.');
      return;
    }

    const newLoan = {
      userId: currentUser.id,
      userName: currentUser.name,
      bookId: book.id,
      bookTitle: book.title,
      borrowDate: new Date().toLocaleDateString('ko-KR', { month: '2-digit', day: '2-digit' }).replace('.', '').replace(' ', '.'),
      returnDate: addDays(LOAN_DAYS).toLocaleDateString('ko-KR', { month: '2-digit', day: '2-digit' }).replace('.', '').replace(' ', '.'),
      dDay: -LOAN_DAYS,
      progress: 0
    };

    try {
      const res = await authFetch('/api/loans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newLoan)
      });

      if (res.ok) {
        await fetchBooks();
        await fetchLoans();
        setScreen('my-loans');
      } else if (res.status === 400) {
        toastApi.info('이미 대출 중인 도서입니다. 최신 상태를 확인해 주세요.');
        fetchBooks();
      } else {
        toastApi.error('대출 처리 중 오류가 발생했습니다.');
      }
    } catch (err) {
      console.error('Loan failed:', err);
      toastApi.error('서버와의 통신에 실패했습니다.');
    }
  };

  // book-detail 진입 시 어느 화면에서 왔는지 추적 → handleBack 정확히 복귀
  type BookSource = 'home' | 'search-results' | 'my-loans' | 'shelf-browse';
  const [bookDetailSource, setBookDetailSource] = useState<BookSource>('home');

  const navigateToBook = (book: Book, source: BookSource = 'home') => {
    setSelectedBook(book);
    setBookDetailSource(source);
    setScreen('book-detail');
  };

  const handleBack = () => {
    if (adminBackFn) { adminBackFn(); return; }
    if (screen === 'book-detail') {
      if (bookDetailSource === 'my-loans') {
        setScreen('my-loans');
      } else if (bookDetailSource === 'search-results' && searchQuery) {
        setScreen('search-results');
      } else if (bookDetailSource === 'shelf-browse') {
        // 보고 있던 칸이 그대로 남아 있으므로 그 목록으로 돌아간다.
        setScreen('shelf-browse');
      } else {
        setScreen('home');
      }
      setSelectedBook(null);
    } else if (screen === 'search-results') {
      setScreen('home');
      setSearchQuery('');
    } else if (screen === 'shelf-browse') {
      if (shelfCell) setShelfCell(null);
      else setScreen('home');
    } else if (screen === 'admin') {
      setScreen('profile');
    }
  };

  const handleReturnFromDetail = async (loanId: number, bookTitle: string) => {
    if (!window.confirm(`'${bookTitle}'을(를) 반납하시겠어요?`)) return;
    try {
      const res = await authFetch(`/api/loans/${loanId}`, { method: 'DELETE' });
      if (res.ok) {
        await fetchBooks();
        await fetchLoans();
        setScreen('my-loans');
        setSelectedBook(null);
      } else {
        toastApi.error('반납 처리 중 오류가 발생했습니다.');
      }
    } catch (err) {
      console.error('Return failed:', err);
      toastApi.error('서버와의 통신에 실패했습니다.');
    }
  };

  const getHeaderTitle = () => {
    switch (screen) {
      case 'home': return '오늘책방';
      case 'book-detail': return '오늘책방';
      case 'my-loans': return '오늘책방';
      case 'profile': return '내 정보';
      case 'admin': return '오늘책방';
      case 'search-results': return '검색 결과';
      case 'shelf-browse': return '서가 둘러보기';
      default: return '오늘책방';
    }
  };

  // 자동 로그인 확인 중 스플래시 화면
  if (isAutoLogging) {
    return (
      <div className="min-h-screen bg-surface flex flex-col items-center justify-center gap-5">
        <div className="w-[72px] h-[72px] rounded-[20px] bg-[#eef2e0] flex items-center justify-center shadow-md">
          <Sprout size={32} className="text-primary" strokeWidth={1.8} />
        </div>
        <div className="w-5 h-5 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
      </div>
    );
  }

  if (screen === 'login') {
    return (
      <LoginScreen
        onLogin={(user) => {
          setCurrentUser(user);
          setScreen('home');
        }}
        onAdmin={(user) => {
          setCurrentUser(user);
          setScreen('admin');
        }}
        onSignup={() => setScreen('signup')}
      />
    );
  }

  if (screen === 'signup') {
    return (
      <SignupScreen
        onBack={() => setScreen('login')}
        setScreen={setScreen}
      />
    );
  }

  return (
    <div className="min-h-screen bg-surface font-sans text-onSurface w-full max-w-md mx-auto relative shadow-2xl shadow-primary/10 overflow-x-hidden">
      <Header
        title={getHeaderTitle()}
        showBack={false}
        rightText={screen === 'admin' ? (adminBackFn ? '운영관리' : '운영현황') : undefined}
        exitLabel={adminBackFn ? '뒤로' : (screen === 'book-detail' || screen === 'search-results' || screen === 'shelf-browse') ? '뒤로' : undefined}
        onBack={adminBackFn ?? handleBack}
      />

      <main className="flex flex-col h-screen h-dvh" style={{ height: '100dvh' }}>
        <AnimatePresence mode="wait">
          {screen === 'home' && (
            <motion.div key="home" className="contents">
              <HomeScreen userName={currentUser?.name || '독서가'} loans={loans} selectBook={(b) => navigateToBook(b, 'home')} onSearch={handleSearch} onNewBooks={handleNewBooks} onExhibits={handleExhibits} exhibitCount={exhibitBooks.length} exhibitName={exhibitBooks[0]?.exhibit?.name} setScreen={setScreen} rooms={roomInfos} onPickRoom={openShelfRoom} newBooksSince={newBooksSince} />
            </motion.div>
          )}
          {screen === 'search-results' && (
            <motion.div key="results" className="contents">
              <SearchResultsScreen
                query={searchQuery}
                results={searchResults}
                allBooks={books}
                selectBook={(b) => navigateToBook(b, 'search-results')}
                onSearch={handleSearch}
                onShowLastAdded={handleShowLastAdded}
              />
            </motion.div>
          )}
          {screen === 'shelf-browse' && browseRoom && (
            <motion.div key="shelf" className="contents">
              {shelfCell && browseCell ? (
                <ShelfSectionScreen
                  room={browseRoom.name}
                  shelf={shelfCell.shelf}
                  cell={browseCell}
                  selectBook={(b) => navigateToBook(b, 'shelf-browse')}
                />
              ) : (
                <ShelfBrowseScreen
                  room={browseRoom}
                  shelfName={shelfName}
                  onPickShelf={setShelfName}
                  onPickCell={(shelf, row, col) => {
                    setShelfName(shelf);
                    setShelfCell({ shelf, row, col });
                  }}
                />
              )}
            </motion.div>
          )}
          {screen === 'book-detail' && selectedBook && (
            <motion.div key="detail" className="contents">
              <BookDetailScreen
                book={selectedBook}
                onBack={handleBack}
                onLoan={handleLoan}
                currentLoan={
                  bookDetailSource === 'my-loans'
                    ? loans.find((l) => l.bookId === selectedBook.id)
                    : undefined
                }
                onReturn={handleReturnFromDetail}
                userName={currentUser?.name}
              />
            </motion.div>
          )}
          {screen === 'my-loans' && (
            <motion.div key="loans" className="contents">
               <MyLoansScreen
                loans={loans}
                setLoans={setLoans}
                selectBook={(b) => navigateToBook(b, 'my-loans')}
                refreshLoans={async () => {
                  await fetchLoans();
                  await fetchBooks();
                }}
                userName={currentUser?.name || ''}
              />
            </motion.div>
          )}
          {screen === 'profile' && (
            <motion.div key="profile" className="contents">
              <ProfileScreen
                currentUser={currentUser}
                setCurrentUser={setCurrentUser}
                onLogout={() => {
                  localStorage.removeItem('autologin_creds');
                  setAuthToken(null);
                  setCurrentUser(null);
                  setScreen('login');
                }}
                onAdmin={() => setScreen('admin')}
                profileImage={profileImage}
                setProfileImage={setProfileImage}
              />
            </motion.div>
          )}
          {screen === 'admin' && currentUser?.level === '관리자' && (
            <motion.div key="admin" className="contents">
              <AdminDashboard
                setScreen={setScreen}
                onSubViewChange={(fn) => setAdminBackFn(fn ? () => fn : null)}
                setBooks={(newBooks) => {
                  if (typeof newBooks === 'function') {
                    setBooks(prev => {
                      const updated = newBooks(prev);
                      saveBooksToServer(updated);
                      return updated;
                    });
                  } else {
                    setBooks(newBooks);
                    saveBooksToServer(newBooks);
                  }
                }}
              />
            </motion.div>
          )}
          {screen === 'admin' && currentUser?.level !== '관리자' && (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
              <AlertCircle size={48} className="text-error mb-4" />
              <h2 className="text-xl font-black text-onSurface">접근 권한이 없습니다.</h2>
              <p className="text-sm text-onSurfaceVariant mt-2">관리자만 이용 가능한 페이지입니다.</p>
              <button onClick={() => setScreen('home')} className="mt-8 bg-primary text-white px-8 py-3 rounded-xl font-bold active:scale-95 transition-all">홈으로 이동</button>
            </div>
          )}
        </AnimatePresence>
      </main>

      <BottomNav
        active={
          screen === 'book-detail'
            ? (bookDetailSource === 'my-loans' ? 'my-loans' : 'home')
            : (screen === 'admin' || screen === 'search-results' || screen === 'shelf-browse' ? 'home' : screen)
        }
        setScreen={setScreen}
      />
    </div>
  );
}
