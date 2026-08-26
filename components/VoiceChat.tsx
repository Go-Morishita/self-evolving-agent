"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import DeployStatus, { type Pending } from "./DeployStatus";
import HistoryList from "./HistoryList";

/* ---------- Web Speech API の最小型定義 ---------- */

type SpeechAlternative = { transcript: string };
type SpeechResult = ArrayLike<SpeechAlternative> & { isFinal: boolean };
type SpeechEvent = { resultIndex: number; results: ArrayLike<SpeechResult> };

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

type RecognitionCtor = new () => Recognition;

function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/* ---------- 会話モデル ---------- */

type Trace = { kind: "status" | "tool" | "tool_result" | "blocked" | "error"; text: string; ok?: boolean };
type Message = { id: string; role: "user" | "assistant"; content: string; traces: Trace[] };
type Capabilities = { evolve: boolean; github: boolean; vercelApi: boolean; passcodeRequired: boolean };
type VersionInfo = { env: string; capabilities: Capabilities };

type AgentEvent =
  | { type: "status"; text: string }
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; detail: string }
  | { type: "tool_result"; name: string; ok: boolean; detail: string }
  | { type: "commit"; sha: string; url: string | null; summary: string; files: string[] }
  | { type: "blocked"; category: string; reason: string }
  | { type: "error"; message: string }
  | { type: "done" };

const TOOL_LABEL: Record<string, string> = {
  list_workspace: "自分の構成を確認",
  read_file: "読み込み",
  apply_changes: "自分を書き換え",
};

/** 読み上げ用に記号を落とす。 */
function forSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[*_`#>|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 700);
}

let seq = 0;
const nextId = () => `m${++seq}`;

export default function VoiceChat({ greeting }: { greeting: string }) {
  const [messages, setMessages] = useState<Message[]>([
    { id: "greeting", role: "assistant", content: greeting, traces: [] },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [thinking, setThinking] = useState("");
  const [listening, setListening] = useState(false);
  const [ttsOn, setTtsOn] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [env, setEnv] = useState<string>("");
  const [passcode, setPasscode] = useState("");
  const [voiceSupported, setVoiceSupported] = useState(true);

  const logRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  useEffect(() => {
    setVoiceSupported(getRecognitionCtor() !== null);
    fetch("/api/version", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: VersionInfo) => {
        setCaps(d.capabilities);
        setEnv(d.env);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, thinking]);

  const speak = useCallback(
    (text: string) => {
      if (!ttsOn || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      const body = forSpeech(text);
      if (!body) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(body);
      utterance.lang = "ja-JP";
      utterance.rate = 1.05;
      window.speechSynthesis.speak(utterance);
    },
    [ttsOn],
  );

  const send = useCallback(
    async (text: string) => {
      const body = text.trim();
      if (!body || busy) return;

      const userMessage: Message = { id: nextId(), role: "user", content: body, traces: [] };
      const agentId = nextId();
      const history = [...messagesRef.current, userMessage]
        .filter((m) => m.id !== "greeting")
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [
        ...prev,
        userMessage,
        { id: agentId, role: "assistant", content: "", traces: [] },
      ]);
      setInput("");
      setBusy(true);
      setThinking("");

      const patch = (fn: (m: Message) => Message) =>
        setMessages((prev) => prev.map((m) => (m.id === agentId ? fn(m) : m)));
      const addTrace = (trace: Trace) => patch((m) => ({ ...m, traces: [...m.traces, trace] }));

      let spoken = "";

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history, passcode }),
        });

        if (!res.ok || !res.body) {
          const detail = await res.text().catch(() => "");
          throw new Error(detail.slice(0, 300) || `HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";

          for (const chunk of chunks) {
            const line = chunk.trim();
            if (!line.startsWith("data:")) continue;

            let event: AgentEvent;
            try {
              event = JSON.parse(line.slice(5).trim()) as AgentEvent;
            } catch {
              continue;
            }

            switch (event.type) {
              case "text":
                spoken += event.delta;
                setThinking("");
                patch((m) => ({ ...m, content: m.content + event.delta }));
                break;
              case "thinking":
                setThinking((t) => (t + event.delta).slice(-180));
                break;
              case "status":
                addTrace({ kind: "status", text: event.text });
                break;
              case "tool":
                addTrace({
                  kind: "tool",
                  text: `${TOOL_LABEL[event.name] ?? event.name}${event.detail ? ` — ${event.detail}` : ""}`,
                });
                break;
              case "tool_result":
                addTrace({ kind: "tool_result", text: event.detail, ok: event.ok });
                break;
              case "commit":
                setPending({ sha: event.sha, summary: event.summary, startedAt: Date.now() });
                setHistoryKey((k) => k + 1);
                break;
              case "blocked":
                addTrace({ kind: "blocked", text: `ブロック (${event.category}): ${event.reason}` });
                break;
              case "error":
                addTrace({ kind: "error", text: event.message });
                break;
              case "done":
                break;
            }
          }
        }
      } catch (e) {
        addTrace({ kind: "error", text: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusy(false);
        setThinking("");
        if (spoken) speak(spoken);
      }
    },
    [busy, passcode, speak],
  );

  const toggleMic = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.lang = "ja-JP";
    recognition.continuous = false;
    recognition.interimResults = true;

    let finalText = "";
    recognition.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) finalText += transcript;
        else interim += transcript;
      }
      setInput(finalText + interim);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      if (finalText.trim()) void send(finalText);
    };

    recognitionRef.current = recognition;
    setListening(true);
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    recognition.start();
  }, [listening, send]);

  const repair = useCallback(
    (log: string) => {
      setPending(null);
      void send(
        "さっきの変更でビルドが失敗しました。以下がビルドログの末尾です。原因を特定して直してください。\n\n" +
          log.slice(-3000),
      );
    },
    [send],
  );

  const needPasscode = caps?.passcodeRequired ?? false;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="chat">
        <div className="chat-log" ref={logRef}>
          {messages.map((m) => (
            <div key={m.id} className="stack" style={{ gap: 6 }}>
              {m.traces.length > 0 && (
                <div className="trace">
                  {m.traces.map((t, i) => (
                    <span key={i} className={t.kind === "blocked" || t.kind === "error" ? "trace-blocked" : undefined}>
                      {t.kind === "tool_result" ? (t.ok ? "✓ " : "✕ ") : "· "}
                      {t.text}
                    </span>
                  ))}
                </div>
              )}
              {(m.content || m.role === "user") && (
                <div className={`bubble ${m.role === "user" ? "bubble-user" : "bubble-agent"}`}>
                  {m.content}
                </div>
              )}
            </div>
          ))}

          {busy && thinking && (
            <div className="trace">
              <span>考えています… {thinking}</span>
            </div>
          )}
          {busy && !thinking && messages[messages.length - 1]?.content === "" && (
            <div className="trace">
              <span>…</span>
            </div>
          )}
        </div>

        <div className="composer">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send(input);
              }
            }}
            placeholder={listening ? "聞いています…" : "話しかけるか、ここに書いてください"}
            aria-label="エージェントへのメッセージ"
            disabled={busy}
          />
          <button
            className={`mic ${listening ? "mic-on" : ""}`}
            onClick={toggleMic}
            disabled={busy || !voiceSupported}
            title={voiceSupported ? "音声で話す" : "このブラウザは音声入力に対応していません"}
            aria-label="音声で話す"
            aria-pressed={listening}
          >
            {listening ? "■" : "🎤"}
          </button>
          <button
            className="btn btn-accent"
            onClick={() => void send(input)}
            disabled={busy || !input.trim()}
          >
            送る
          </button>
        </div>

        <div className="toolbar">
          <label className="row" style={{ gap: 6, cursor: "pointer" }}>
            <input type="checkbox" checked={ttsOn} onChange={(e) => setTtsOn(e.target.checked)} />
            読み上げ
          </label>
          {needPasscode && (
            <input
              className="input"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="変更用の合言葉"
              style={{ maxWidth: 160, padding: "4px 10px", fontSize: 12 }}
              aria-label="変更用の合言葉"
            />
          )}
          {caps && !caps.evolve && (
            <span className="badge" title="GITHUB_TOKEN が未設定か EVOLVE_ENABLED=false です">
              いまは会話と読み取りのみ
            </span>
          )}
          {env === "development" && caps?.github === false && (
            <span className="badge">ローカルモード（手元のファイルを直接編集）</span>
          )}
          {!voiceSupported && <span className="badge">音声入力は Chrome / Safari で</span>}
        </div>
      </div>

      <DeployStatus pending={pending} onRepair={repair} onDeployed={() => setHistoryKey((k) => k + 1)} />
      <HistoryList refreshKey={historyKey} />
    </div>
  );
}
