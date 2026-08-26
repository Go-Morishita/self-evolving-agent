"use client";

import { panels } from "@/evolving/panels";
import { manifest } from "@/core/loaders";
import PanelBoundary from "./PanelBoundary";

/**
 * 進化するキャンバス。
 *
 * ここがクライアント境界なので、evolving/panels/*.tsx は例外なくブラウザ側で動く。
 * = 生成コードはサーバの環境変数・ファイルシステム・DB に構造的に到達できない。
 * 「何を書かせないか」の半分は、この一行の配置で決まっている。
 */
export default function PanelHost() {
  if (manifest.panels.length === 0) {
    return (
      <div className="panel panel-full">
        <p className="muted">パネルがありません。エージェントに何か作ってもらってください。</p>
      </div>
    );
  }

  return (
    <div className="canvas">
      {manifest.panels.map((panel) => {
        const Panel = panels[panel.id];
        return (
          <section key={panel.id} className={`panel panel-${panel.span}`}>
            <h2 className="panel-title">{panel.title}</h2>
            <PanelBoundary id={panel.id}>
              {Panel ? (
                <Panel />
              ) : (
                <p className="muted">'{panel.id}' は登録簿にありません。</p>
              )}
            </PanelBoundary>
          </section>
        );
      })}
    </div>
  );
}
