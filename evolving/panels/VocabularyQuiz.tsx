import { useMemo, useState, useEffect } from "react";

type Card = {
  front: string;
  back: string;
};

const KEY = "evolving.vocabularyQuiz.cards";
const DEFAULT_CARDS: Card[] = [
  { front: "apple", back: "りんご" },
  { front: "improve", back: "改善する" },
  { front: "calm", back: "落ち着いた" },
];

function clean(value: string) {
  return value.replace(/[\t\n\r]/g, " ").trim();
}

function parseCards(value: string) {
  const parsed = value
    .split("\n")
    .map((line) => {
      const [front = "", back = ""] = line.split("\t");
      return { front: front.trim(), back: back.trim() };
    })
    .filter((card) => card.front.length > 0 && card.back.length > 0);

  return parsed.length > 0 ? parsed : DEFAULT_CARDS;
}

function stringifyCards(cards: Card[]) {
  return cards.map((card) => `${clean(card.front)}\t${clean(card.back)}`).join("\n");
}

export default function VocabularyQuiz() {
  const [cards, setCards] = useState<Card[]>(DEFAULT_CARDS);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [index, setIndex] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);
  const [known, setKnown] = useState(0);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved !== null) {
        setCards(parseCards(saved));
      }
    } catch {
      // localStorage が使えない環境では初期カードだけで動く
    }
  }, []);

  const current = useMemo(() => {
    if (cards.length === 0) {
      return undefined;
    }
    return cards[index % cards.length];
  }, [cards, index]);

  const updateCards = (next: Card[]) => {
    setCards(next);
    try {
      localStorage.setItem(KEY, stringifyCards(next));
    } catch {
      // 保存できなくてもクイズ自体は続けられる
    }
  };

  const addCard = () => {
    const nextFront = clean(front);
    const nextBack = clean(back);
    if (nextFront.length === 0 || nextBack.length === 0) {
      return;
    }
    updateCards([{ front: nextFront, back: nextBack }, ...cards]);
    setFront("");
    setBack("");
    setIndex(0);
    setShowAnswer(false);
  };

  const nextCard = (remembered: boolean) => {
    if (remembered) {
      setKnown((value) => value + 1);
    } else {
      setAgain((value) => value + 1);
    }
    setIndex((value) => value + 1);
    setShowAnswer(false);
  };

  const deleteCurrent = () => {
    if (!current) {
      return;
    }
    const currentIndex = index % cards.length;
    const next = cards.filter((_, cardIndex) => cardIndex !== currentIndex);
    updateCards(next.length > 0 ? next : DEFAULT_CARDS);
    setIndex(0);
    setShowAnswer(false);
  };

  return (
    <div className="stack">
      <div className="card stack" style={{ textAlign: "center" }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="badge">{cards.length} 語</span>
          <span className="muted">覚えた {known} / もう一回 {again}</span>
        </div>
        <div className="display" style={{ fontSize: 34, lineHeight: 1.25 }}>
          {showAnswer ? current?.back : current?.front}
        </div>
        <p className="muted">{showAnswer ? "意味を確認しました" : "英単語を見て意味を思い出してください"}</p>
        <div className="row" style={{ justifyContent: "center", flexWrap: "wrap" }}>
          <button className="btn btn-accent" onClick={() => setShowAnswer((value) => !value)}>
            {showAnswer ? "単語に戻す" : "答えを見る"}
          </button>
          <button className="btn" onClick={() => nextCard(true)}>覚えた</button>
          <button className="btn" onClick={() => nextCard(false)}>もう一回</button>
          <button className="btn" onClick={deleteCurrent}>削除</button>
        </div>
      </div>

      <div className="grid-2">
        <input
          className="input"
          value={front}
          onChange={(e) => setFront(e.target.value)}
          placeholder="英単語"
          aria-label="英単語"
        />
        <input
          className="input"
          value={back}
          onChange={(e) => setBack(e.target.value)}
          placeholder="意味"
          aria-label="意味"
        />
      </div>
      <button className="btn btn-accent" onClick={addCard}>カードを追加</button>

      <div className="scroll" style={{ maxHeight: 150 }}>
        <div className="stack">
          {cards.map((card, cardIndex) => (
            <div className="row card" key={`${card.front}-${card.back}-${cardIndex}`} style={{ justifyContent: "space-between" }}>
              <strong>{card.front}</strong>
              <span className="muted">{card.back}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
