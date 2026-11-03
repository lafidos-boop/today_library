// 장르 선택 — 입고와 수정이 같은 17개 분류에서 고른다.
//
// 시트에 남아 있는 옛 표기(만화/스포츠 같은)는 이 목록에 없다. 그런 책을 수정 화면에서 열면
// 현재값을 "(기존 표기)"로 맨 위에 끼워 넣어 그대로 선택된 상태로 둔다. 위치만 고치러 들어온
// 사람이 장르까지 모르게 바꿔 버리는 일이 없도록, 새 분류를 직접 고를 때만 바뀐다.
import React from 'react';
import { GENRE_CATEGORIES, isLegacyGenre } from './genres';

export const GenreSelect = ({
  value,
  onChange,
  label = '장르',
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) => {
  const legacy = isLegacyGenre(value);

  return (
    <div>
      <label className="text-xs font-bold text-onSurfaceVariant px-1 block mb-2">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-white border border-[#e2e3d6]/60 rounded-xl py-3.5 px-3 text-base font-medium font-korean focus:ring-2 focus:ring-primary/20 transition-all appearance-none"
      >
        <option value="">선택</option>
        {legacy && <option value={value}>{value} (기존 표기)</option>}
        {GENRE_CATEGORIES.map((g) => (
          <option key={g} value={g}>{g}</option>
        ))}
      </select>
      {legacy && (
        <p className="text-[11px] font-bold text-[#af7c73] px-1 mt-1.5 leading-relaxed">
          예전 표기입니다. 새 분류를 고르면 바뀌고, 그냥 두면 그대로 남습니다.
        </p>
      )}
    </div>
  );
};
