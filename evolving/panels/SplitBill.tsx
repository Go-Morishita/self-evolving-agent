import { useMemo, useState } from "react";

const yenFormatter = new Intl.NumberFormat("ja-JP", {
  style: "currency",
  currency: "JPY",
  maximumFractionDigits: 0,
});

export default function SplitBill() {
  const [amount, setAmount] = useState("");
  const [people, setPeople] = useState("2");

  const result = useMemo(() => {
    const total = Math.max(0, Math.floor(Number(amount)));
    const count = Math.max(0, Math.floor(Number(people)));

    if (!total || !count) {
      return null;
    }

    const perPerson = Math.floor(total / count);
    const remainder = total % count;

    return { total, count, perPerson, remainder };
  }, [amount, people]);

  return (
    <div className="stack">
      <div className="grid-2">
        <label className="stack">
          <span className="muted">合計金額</span>
          <input
            className="input"
            type="number"
            min="0"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="例: 12000"
            aria-label="合計金額"
          />
        </label>
        <label className="stack">
          <span className="muted">人数</span>
          <input
            className="input"
            type="number"
            min="1"
            inputMode="numeric"
            value={people}
            onChange={(e) => setPeople(e.target.value)}
            placeholder="例: 4"
            aria-label="人数"
          />
        </label>
      </div>

      <div className="card stack">
        {result ? (
          <>
            <div className="display">{yenFormatter.format(result.perPerson)}</div>
            <p className="muted">
              1人あたり。余り {yenFormatter.format(result.remainder)} は幹事分などで調整してください。
            </p>
          </>
        ) : (
          <>
            <div className="display">—</div>
            <p className="muted">金額と人数を入れると、1人あたりを計算します。</p>
          </>
        )}
      </div>
    </div>
  );
}
