"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * 生成されたパネルが実行時に落ちても、他のパネルとチャットは生かす。
 *
 * ビルドが通らないコードはそもそもデプロイされない（Vercel が直前の版を保つ）が、
 * 実行時例外（未定義参照など）はビルドをすり抜ける。その最後の受け皿。
 */
type Props = { id: string; children: ReactNode };
type State = { error: Error | null };

export default class PanelBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[panel:${this.props.id}] 描画に失敗:`, error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="panel-error">
          <p style={{ margin: "0 0 6px" }}>このパネルの描画に失敗しました。</p>
          <p className="muted" style={{ fontFamily: "var(--mono)", fontSize: 11 }}>
            {this.state.error.message}
          </p>
          <p className="muted" style={{ marginTop: 6 }}>
            エージェントに「{this.props.id} のパネルが落ちている」と伝えると直せます。
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
