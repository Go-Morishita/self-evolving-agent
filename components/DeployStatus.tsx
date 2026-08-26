"use client";

import { useEffect, useRef, useState } from "react";

export type Pending = { sha: string; summary: string; startedAt: number };

type DeploymentInfo = {
  id: string;
  state: "QUEUED" | "INITIALIZING" | "BUILDING" | "READY" | "ERROR" | "CANCELED";
  url: string | null;
  inspectorUrl: string | null;
};

type Phase = "waiting" | "building" | "deployed" | "failed";

const EXPECTED_MS = 150_000;

/**
 * 「いま自分の変更がどこまで進んでいるか」を見せる。
 *
 * Vercel API トークンがあれば QUEUED/BUILDING/READY/ERROR を出す。
 * 無くても /api/version が返す SHA を監視すれば「反映されたか」は必ず分かるので、
 * トークン無しでも体験は成立する。
 */
export default function DeployStatus({
  pending,
  onRepair,
  onDeployed,
}: {
  pending: Pending | null;
  onRepair: (log: string) => void;
  onDeployed: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("waiting");
  const [deployment, setDeployment] = useState<DeploymentInfo | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const notified = useRef(false);

  useEffect(() => {
    if (!pending) return;
    setPhase("waiting");
    setDeployment(null);
    setErrorLog(null);
    setElapsed(0);
    notified.current = false;

    if (pending.sha === "local") {
      setPhase("deployed");
      return;
    }

    let stopped = false;

    const tick = async () => {
      if (stopped) return;
      setElapsed(Date.now() - pending.startedAt);

      const [dep, ver] = await Promise.all([
        fetch(`/api/deployment?sha=${pending.sha}`, { cache: "no-store" })
          .then((r) => r.json())
          .catch(() => null),
        fetch("/api/version", { cache: "no-store" })
          .then((r) => r.json())
          .catch(() => null),
      ]);
      if (stopped) return;

      if (dep?.deployment) {
        setDeployment(dep.deployment);
        if (dep.deployment.state === "ERROR" || dep.deployment.state === "CANCELED") {
          setErrorLog(dep.errorLog ?? null);
          setPhase("failed");
          stopped = true;
          return;
        }
        if (dep.deployment.state !== "READY") setPhase("building");
      }

      // 本番URLが新しい SHA を返したら反映完了（トークンの有無に依存しない判定）
      if (ver?.sha && ver.sha === pending.sha) {
        setPhase("deployed");
        stopped = true;
        if (!notified.current) {
          notified.current = true;
          onDeployed();
        }
        return;
      }

      if (dep?.deployment?.state === "READY") setPhase("building");
    };

    void tick();
    const id = setInterval(() => void tick(), 5000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
    // onRepair / onDeployed は都度新しい関数になりうるので依存に含めない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.sha, pending?.startedAt]);

  if (!pending) return null;

  const seconds = Math.floor(elapsed / 1000);
  const progress =
    phase === "deployed" ? 100 : Math.min(92, Math.round((elapsed / EXPECTED_MS) * 92));

  const label =
    phase === "deployed"
      ? "反映されました"
      : phase === "failed"
        ? "ビルドに失敗しました"
        : phase === "building"
          ? "ビルド中"
          : "デプロイの開始を待っています";

  const dotClass =
    phase === "deployed" ? "dot-ready" : phase === "failed" ? "dot-error" : "dot-building";

  return (
    <div className="deploy">
      <div className="deploy-head">
        <span className={`dot ${dotClass}`} aria-hidden />
        <span>{label}</span>
        {phase !== "deployed" && phase !== "failed" && (
          <span className="badge" style={{ marginLeft: "auto" }}>
            {seconds}秒
          </span>
        )}
      </div>

      <div className="deploy-bar" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${progress}%` }} />
      </div>

      <p className="muted">
        {pending.summary}
        {pending.sha !== "local" && (
          <>
            {" "}
            <code style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{pending.sha.slice(0, 7)}</code>
          </>
        )}
      </p>

      {phase === "deployed" && (
        <div className="row">
          <button className="btn btn-accent" onClick={() => location.reload()}>
            新しい画面を読み込む
          </button>
          {deployment?.url && (
            <a className="badge" href={deployment.url} target="_blank" rel="noreferrer noopener">
              このデプロイを開く
            </a>
          )}
        </div>
      )}

      {phase === "failed" && (
        <>
          {errorLog && <pre className="deploy-log">{errorLog}</pre>}
          <div className="row">
            <button
              className="btn btn-accent"
              onClick={() =>
                onRepair(
                  errorLog ??
                    "Vercel のビルドが失敗しました。ログは取得できていません。直近の変更を見直して修正してください。",
                )
              }
            >
              エージェントに直させる
            </button>
            {deployment?.inspectorUrl && (
              <a className="badge" href={deployment.inspectorUrl} target="_blank" rel="noreferrer noopener">
                Vercel で見る
              </a>
            )}
          </div>
          <p className="muted">
            ビルドが落ちたので、公開中の画面は変更前のまま保たれています。
          </p>
        </>
      )}
    </div>
  );
}
