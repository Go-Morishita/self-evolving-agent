/**
 * ワークスペース層 — 「自分自身のソース」への読み書き。
 *
 * 二つの実装を持つ。
 *  - GitHubWorkspace: 本番。Git Data API で 1 コミットにまとめて push → Vercel が自動デプロイ
 *  - LocalWorkspace:  ローカル開発。fs に直接書く → next dev の HMR で即座に自己進化が見える
 *
 * 読み取りは必ずブランチの HEAD を見る。デプロイ済みバンドルを読むと、
 * 1デプロイ周期のあいだに複数回変更したときに古い内容を掴んでしまうため。
 */
import {
  COMMIT_AUTHOR,
  GITHUB_BRANCH,
  GITHUB_REPO,
  GITHUB_TOKEN,
  HAS_GITHUB,
} from "../config";
import type { Change } from "../guardrails";
import { isReadable } from "../guardrails/paths";

export type CommitResult = { sha: string; url: string | null };

export interface Workspace {
  readonly kind: "github" | "local";
  /** evolving/ 配下の全ファイルを path -> content で返す。 */
  readAll(): Promise<Record<string, string>>;
  read(path: string): Promise<string | null>;
  commit(input: { message: string; changes: Change[] }): Promise<CommitResult>;
}

const GH = "https://api.github.com";

async function gh<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${GH}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} ${path}: ${body.slice(0, 400)}`);
  }
  return (await res.json()) as T;
}

class GitHubWorkspace implements Workspace {
  readonly kind = "github" as const;

  async readAll(): Promise<Record<string, string>> {
    type TreeResponse = { tree: { path: string; type: string; sha: string }[] };
    const tree = await gh<TreeResponse>(
      `/repos/${GITHUB_REPO}/git/trees/${GITHUB_BRANCH}?recursive=1`,
    );

    const targets = tree.tree.filter((e) => e.type === "blob" && isReadable(e.path));
    const entries = await Promise.all(
      targets.map(async (entry) => {
        const blob = await gh<{ content: string; encoding: string }>(
          `/repos/${GITHUB_REPO}/git/blobs/${entry.sha}`,
        );
        const content =
          blob.encoding === "base64"
            ? Buffer.from(blob.content, "base64").toString("utf8")
            : blob.content;
        return [entry.path, content] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  async read(path: string): Promise<string | null> {
    if (!isReadable(path)) return null;
    const all = await this.readAll();
    return all[path] ?? null;
  }

  async commit({ message, changes }: { message: string; changes: Change[] }): Promise<CommitResult> {
    // 1. 現在の HEAD
    const ref = await gh<{ object: { sha: string } }>(
      `/repos/${GITHUB_REPO}/git/ref/heads/${GITHUB_BRANCH}`,
    );
    const parentSha = ref.object.sha;
    const parent = await gh<{ tree: { sha: string } }>(
      `/repos/${GITHUB_REPO}/git/commits/${parentSha}`,
    );

    // 2. 書き込み分を blob 化
    const treeEntries = await Promise.all(
      changes.map(async (change) => {
        if (change.action === "delete") {
          return { path: change.path, mode: "100644", type: "blob", sha: null };
        }
        const blob = await gh<{ sha: string }>(`/repos/${GITHUB_REPO}/git/blobs`, {
          method: "POST",
          body: JSON.stringify({ content: change.content ?? "", encoding: "utf-8" }),
        });
        return { path: change.path, mode: "100644", type: "blob", sha: blob.sha };
      }),
    );

    // 3. tree → commit → ref 更新
    const tree = await gh<{ sha: string }>(`/repos/${GITHUB_REPO}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ base_tree: parent.tree.sha, tree: treeEntries }),
    });

    const commit = await gh<{ sha: string; html_url: string }>(
      `/repos/${GITHUB_REPO}/git/commits`,
      {
        method: "POST",
        body: JSON.stringify({
          message,
          tree: tree.sha,
          parents: [parentSha],
          author: COMMIT_AUTHOR,
          committer: COMMIT_AUTHOR,
        }),
      },
    );

    await gh(`/repos/${GITHUB_REPO}/git/refs/heads/${GITHUB_BRANCH}`, {
      method: "PATCH",
      body: JSON.stringify({ sha: commit.sha, force: false }),
    });

    return { sha: commit.sha, url: commit.html_url };
  }
}

class LocalWorkspace implements Workspace {
  readonly kind = "local" as const;

  private async fsMod() {
    const [fs, path] = await Promise.all([import("node:fs/promises"), import("node:path")]);
    return { fs, path, root: process.cwd() };
  }

  async readAll(): Promise<Record<string, string>> {
    const { fs, path, root } = await this.fsMod();
    const out: Record<string, string> = {};

    const walk = async (rel: string): Promise<void> => {
      const abs = path.join(root, rel);
      const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const child = `${rel}/${entry.name}`;
        if (entry.isDirectory()) await walk(child);
        else if (isReadable(child)) out[child] = await fs.readFile(path.join(root, child), "utf8");
      }
    };
    await walk("evolving");
    return out;
  }

  async read(p: string): Promise<string | null> {
    if (!isReadable(p)) return null;
    const { fs, path, root } = await this.fsMod();
    return fs.readFile(path.join(root, p), "utf8").catch(() => null);
  }

  async commit({ changes }: { message: string; changes: Change[] }): Promise<CommitResult> {
    const { fs, path, root } = await this.fsMod();
    for (const change of changes) {
      const abs = path.join(root, change.path);
      if (change.action === "delete") {
        await fs.rm(abs, { force: true });
      } else {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, change.content ?? "", "utf8");
      }
    }
    return { sha: "local", url: null };
  }
}

export function getWorkspace(): Workspace {
  return HAS_GITHUB ? new GitHubWorkspace() : new LocalWorkspace();
}

export type HistoryEntry = {
  sha: string;
  shortSha: string;
  message: string;
  date: string;
  url: string;
};

export async function listHistory(limit = 20): Promise<HistoryEntry[]> {
  if (!HAS_GITHUB) return [];
  type CommitItem = {
    sha: string;
    html_url: string;
    commit: { message: string; author: { date: string } };
  };
  const commits = await gh<CommitItem[]>(
    `/repos/${GITHUB_REPO}/commits?sha=${GITHUB_BRANCH}&path=evolving&per_page=${limit}`,
  );
  return commits.map((c) => ({
    sha: c.sha,
    shortSha: c.sha.slice(0, 7),
    message: c.commit.message.split("\n")[0],
    date: c.commit.author.date,
    url: c.html_url,
  }));
}

/** 指定コミット時点の evolving/ 配下を丸ごと読む（ロールバック用）。 */
export async function readEvolvingAt(sha: string): Promise<Record<string, string>> {
  if (!HAS_GITHUB) throw new Error("GitHub が設定されていません");
  type TreeResponse = { tree: { path: string; type: string; sha: string }[] };
  const tree = await gh<TreeResponse>(`/repos/${GITHUB_REPO}/git/trees/${sha}?recursive=1`);
  const targets = tree.tree.filter((e) => e.type === "blob" && isReadable(e.path));
  const entries = await Promise.all(
    targets.map(async (entry) => {
      const blob = await gh<{ content: string; encoding: string }>(
        `/repos/${GITHUB_REPO}/git/blobs/${entry.sha}`,
      );
      const content =
        blob.encoding === "base64"
          ? Buffer.from(blob.content, "base64").toString("utf8")
          : blob.content;
      return [entry.path, content] as const;
    }),
  );
  return Object.fromEntries(entries);
}
