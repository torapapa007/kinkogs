import type { NodeType } from './types.js';

export interface ElementColorPalette {
  artist: string;
  producer: string;
  both: string;
  label: string;
  decade: string;
  style: string;
  work: string;
  recommendation: string;
}

export interface NamedColorPalette {
  id: string;
  name: string;
  colors: ElementColorPalette;
  isCustom?: boolean;
}

export const PALETTE_ELEMENT_KEYS: Array<{
  key: keyof ElementColorPalette;
  labelJa: string;
  labelEn: string;
}> = [
  { key: 'artist', labelJa: 'アーティスト', labelEn: 'Artist' },
  { key: 'producer', labelJa: 'プロデューサー', labelEn: 'Producer' },
  { key: 'both', labelJa: '兼任', labelEn: 'Both' },
  { key: 'decade', labelJa: '年代', labelEn: 'Decade' },
  { key: 'label', labelJa: 'レーベル', labelEn: 'Label' },
  { key: 'style', labelJa: 'スタイル', labelEn: 'Style' },
  { key: 'work', labelJa: 'レコード盤', labelEn: 'Records' },
  { key: 'recommendation', labelJa: 'おすすめ', labelEn: 'Recommended' },
];

/**
 * Discogs 登録枚数 Top 5 ジャンル名を冠した 5 種類のプリセットカラーセット。
 * （Rock / Electronic / Funk / Soul / Pop / Jazz）
 */
export const PRESET_COLOR_PALETTES: NamedColorPalette[] = [
  {
    id: 'rock',
    name: 'Rock',
    colors: {
      artist: '#ef4444',         // クリムゾンレッド
      producer: '#f59e0b',       // マーシャルアンバー
      both: '#e879f9',           // エレクトリックマゼンタ
      label: '#14b8a6',          // ヴィンテージティール
      decade: '#fb923c',         // バーントオレンジ
      style: '#a78bfa',          // サイケパープル
      work: '#e7e5e4',           // ウォームストーン
      recommendation: '#facc15', // ゴールド
    },
  },
  {
    id: 'electronic',
    name: 'Electronic',
    colors: {
      artist: '#38bdf8',         // シアン（初期 Kinkogs 準拠）
      producer: '#f59e0b',       // アンバー
      both: '#c084fc',           // バイオレット
      label: '#34d399',          // ネオンミント
      decade: '#fb7185',         // コーラルネオン
      style: '#818cf8',          // インディゴ
      work: '#e2e8f0',           // クールシルバー
      recommendation: '#fde047', // エレクトリックイエロー
    },
  },
  {
    id: 'funk-soul',
    name: 'Funk / Soul',
    colors: {
      artist: '#f97316',         // サンセットオレンジ
      producer: '#eab308',       // ディスコゴールド
      both: '#d946ef',           // グルーヴプラム
      label: '#2dd4bf',          // ターコイズ
      decade: '#f43f5e',         // チェリーコーラル
      style: '#fb7185',          // ローズピンク
      work: '#fef3c7',           // クリームヴァイナル
      recommendation: '#a3e635', // アシッドライム
    },
  },
  {
    id: 'pop',
    name: 'Pop',
    colors: {
      artist: '#0ea5e9',         // スカイブルー
      producer: '#fb7185',       // キャンディローズ
      both: '#a855f7',           // ラベンダーポップ
      label: '#10b981',          // エメラルドミント
      decade: '#f472b6',         // バブルガムピンク
      style: '#6366f1',          // ブライトインディゴ
      work: '#f1f5f9',           // ブライトホワイト
      recommendation: '#facc15', // サニーイエロー
    },
  },
  {
    id: 'jazz',
    name: 'Jazz',
    colors: {
      artist: '#3b82f6',         // ブルーノートブルー
      producer: '#d97706',       // ブラスゴールド
      both: '#be123c',           // ディープバーガンディ
      label: '#059669',          // スモーキーセージ
      decade: '#9333ea',         // ミッドナイトプラム
      style: '#06b6d4',          // クールシアン
      work: '#fde68a',           // エイジドクリーム
      recommendation: '#f8fafc', // スポットライトホワイト
    },
  },
];

export const DEFAULT_PALETTE_ID = 'electronic';

export function getPresetPalette(id: string | undefined | null): NamedColorPalette {
  return PRESET_COLOR_PALETTES.find((p) => p.id === id) ?? PRESET_COLOR_PALETTES[1];
}

export function resolveActivePalette(
  activeId: string | undefined | null,
  customPalettes: NamedColorPalette[] = []
): NamedColorPalette {
  if (activeId) {
    const custom = customPalettes.find((p) => p.id === activeId);
    if (custom) return custom;
    const preset = PRESET_COLOR_PALETTES.find((p) => p.id === activeId);
    if (preset) return preset;
  }
  return getPresetPalette(DEFAULT_PALETTE_ID);
}

export function getPaletteNodeColor(
  palette: ElementColorPalette,
  type: NodeType,
  personKind?: 'artist' | 'producer' | 'both' | 'other'
): string {
  if (type === 'person') {
    if (personKind === 'producer') return palette.producer;
    if (personKind === 'both') return palette.both;
    if (personKind === 'other') return '#94a3b8';
    return palette.artist;
  }
  return palette[type];
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return hex;
}
