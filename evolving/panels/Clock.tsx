import { useEffect, useState } from "react";

export default function Clock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="stack">
      <div className="display">
        {now ? now.toLocaleTimeString("ja-JP", { hour12: false }) : "--:--:--"}
      </div>
      <p className="muted">
        {now
          ? now.toLocaleDateString("ja-JP", {
              year: "numeric",
              month: "long",
              day: "numeric",
              weekday: "long",
            })
          : "読み込み中"}
      </p>
    </div>
  );
}
