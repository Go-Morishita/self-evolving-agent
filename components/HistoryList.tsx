"use client";

import { useEffect, useState } from "react";

type Entry = { sha: string; shortSha: string; message: string; date: string; url: string };

export default function HistoryList({ refreshKey }: { refreshKey: number }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/history", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { available: boolean; entries: Entry[] }) => {
        if (cancelled) return;
        setAvailable(data.available);
        setEntries(data.entries ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (!available || entries.length === 0) return null;

  return (
    <div className="history">
      <strong style={{ fontSize: 13 }}>進化の履歴</strong>
      <ol>
        {entries.map((e) => (
          <li key={e.sha}>
            <code>{e.shortSha}</code>
            <a href={e.url} target="_blank" rel="noreferrer noopener">
              {e.message.replace(/^feat\(evolving\):\s*/, "").replace(/^revert\(evolving\):\s*/, "↩ ")}
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
