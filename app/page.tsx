import PanelHost from "@/components/PanelHost";
import VoiceChat from "@/components/VoiceChat";
import { manifest } from "@/core/loaders";
import { DEPLOYED_SHA } from "@/core/config";

export default function Page() {
  return (
    <div className="app">
      <header className="header">
        <h1>{manifest.title}</h1>
        <span className="tagline">{manifest.tagline}</span>
        <span className="spacer" />
        <span className="badge">v{manifest.version}</span>
        <span className="badge" title="いま動いているコミット">
          {DEPLOYED_SHA ? DEPLOYED_SHA.slice(0, 7) : "local"}
        </span>
      </header>

      <div className="main">
        <div className="col-canvas">
          <PanelHost />
        </div>
        <div className="col-chat">
          <VoiceChat greeting={manifest.greeting} />
        </div>
      </div>
    </div>
  );
}
