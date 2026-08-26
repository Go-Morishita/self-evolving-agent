export default function Welcome() {
  return (
    <div className="stack">
      <p style={{ margin: 0, fontSize: 17, lineHeight: 1.8 }}>
        右側のマイクを押して、話しかけてみてください。
        「ここに割り勘の計算パネルを足して」のように頼むと、私が自分のソースコードを書き換えて
        コミットし、数分後にこの画面がその通りに変わります。
      </p>
      <div className="row">
        <span className="badge">音声で会話</span>
        <span className="badge">自分でコードを書く</span>
        <span className="badge">自動でデプロイ</span>
      </div>
      <p className="muted">
        触れるのはこのパネル群とテーマと私の口調だけです。安全装置そのものには手が届きません。
      </p>
    </div>
  );
}
