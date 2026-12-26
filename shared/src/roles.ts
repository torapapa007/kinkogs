import type { NodeType } from './types.js';

/**
 * Discogs core production role matching rules (case-insensitive).
 * Agreed in design: Producer, Co-producer, Executive Producer, Arranged By, Mixed By.
 */
export const CORE_PRODUCTION_PATTERNS: RegExp[] = [
  /\bproducer\b/i,
  /\bco-?producer\b/i,
  /\bexecutive\s+producer\b/i,
  /\barranged\s+by\b/i,
  /\bmixed\s+by\b/i,
  /\bproduced\s+by\b/i,
];

/** Roles that look like producer in substring checks but are actually distinct roles */
const CORE_PRODUCTION_EXCLUDES: RegExp[] = [
  /\bassociate\s+producer\b/i,
  /\bvideo\s+producer\b/i,
  /\bphoto\s+producer\b/i,
  /\bproducer\s*\[?reissue/i,
];

export function classifyExtraArtistRole(roleRaw: string): 'core_production' | 'other_credit' {
  const parts = roleRaw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (CORE_PRODUCTION_EXCLUDES.some((rx) => rx.test(part))) {
      continue;
    }
    if (CORE_PRODUCTION_PATTERNS.some((rx) => rx.test(part))) {
      return 'core_production';
    }
  }
  return 'other_credit';
}

export function isCoreProductionRole(roleRaw: string): boolean {
  return classifyExtraArtistRole(roleRaw) === 'core_production';
}

/** Discogs artist ID for "Various" */
export const VARIOUS_ARTISTS_DISCOGS_ID = 194;

export function isVariousArtist(discogsId: number, name: string): boolean {
  if (discogsId === VARIOUS_ARTISTS_DISCOGS_ID) return true;
  const normalized = name.trim().toLowerCase();
  return (
    normalized === 'various' ||
    normalized === 'various artists' ||
    normalized === 'v.a.' ||
    normalized === 'va'
  );
}

/** Strip Discogs disambiguation suffix like " (2)" for cleaner display */
export function cleanDiscogsName(name: string): string {
  return name.replace(/\s*\(\d+\)\s*$/, '').trim();
}

export const NODE_COLORS: Record<NodeType, string> = {
  work: '#e2e8f0',
  person: '#38bdf8',
  label: '#34d399',
  decade: '#fb7185',
  style: '#818cf8',
  recommendation: '#fde047',
};

export const PERSON_KIND_COLORS = {
  artist: '#38bdf8',
  producer: '#f59e0b',
  both: '#c084fc',
  other: '#94a3b8',
} as const;

export const EDGE_COLORS = {
  primary_artist: 'rgba(56, 189, 248, 0.34)',
  core_production: 'rgba(245, 158, 11, 0.42)',
  other_credit: 'rgba(148, 163, 184, 0.25)',
  label: 'rgba(52, 211, 153, 0.30)',
  year: 'rgba(251, 113, 133, 0.28)',
  style: 'rgba(129, 140, 248, 0.28)',
  recommendation: 'rgba(253, 224, 71, 0.92)',
} as const;
