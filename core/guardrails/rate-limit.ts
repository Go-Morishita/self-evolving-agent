/**
 * ガードレール層 6: レート制限（インメモリ・ベストエフォート）
 *
 * サーバレスではインスタンスごとに独立するため厳密な保証にはならないが、
 * 「暴走ループが全力でコミットを打ち続ける」事故は十分に防げる。
 * 厳密な保証が要る段階になったら Upstash Redis などに差し替える。
 */
import { MAX_COMMITS_PER_HOUR } from "../config";

const HOUR_MS = 60 * 60 * 1000;
const commits: number[] = [];

export type RateVerdict = { ok: true } | { ok: false; reason: string; retryAfterMs: number };

export function checkCommitBudget(): RateVerdict {
  const now = Date.now();
  while (commits.length > 0 && now - commits[0] > HOUR_MS) commits.shift();

  if (commits.length >= MAX_COMMITS_PER_HOUR) {
    const retryAfterMs = HOUR_MS - (now - commits[0]);
    return {
      ok: false,
      reason: `1時間あたりのコミット上限 (${MAX_COMMITS_PER_HOUR}回) に達しました`,
      retryAfterMs,
    };
  }
  return { ok: true };
}

export function recordCommit(): void {
  commits.push(Date.now());
}

export function commitsInLastHour(): number {
  const now = Date.now();
  return commits.filter((t) => now - t <= HOUR_MS).length;
}
