import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GitBranchesState } from "@xueer/shared";
import { api } from "../../../lib/api";
import { GIT_CHANGED_EVENT } from "./git-events";

export type GitBranchIssue =
  | "invalidName"
  | "exists"
  | "notFound"
  | "alreadyCurrent"
  | "conflict"
  | "inUse"
  | "notGit"
  | "remote"
  | "gitMissing"
  | "failed";

/** Plain-language answers for every failure the host can report. */
const BRANCH_ISSUE_KEY: Record<GitBranchIssue, string> = {
  invalidName: "chat.gitBranches.invalidName",
  exists: "chat.gitBranches.exists",
  notFound: "chat.gitBranches.notFound",
  alreadyCurrent: "chat.gitBranches.alreadyCurrent",
  conflict: "chat.gitBranches.conflict",
  inUse: "chat.gitBranches.inUse",
  notGit: "chat.gitBranches.notGit",
  remote: "chat.gitBranches.remote",
  gitMissing: "chat.gitBranches.gitMissing",
  failed: "chat.gitBranches.failed",
};

/**
 * Map the host's stable branch error sentences onto our own copy, so the
 * panel never prints git plumbing. Kept pure for tests.
 */
export function gitBranchIssue(error: unknown): GitBranchIssue {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (message.includes("远程项目暂不支持切换分支")) return "remote";
  if (message.includes("当前项目不是 git 仓库")) return "notGit";
  if (message.includes("分支名称不符合规则")) return "invalidName";
  if (message.includes("这个分支已经存在")) return "exists";
  if (message.includes("要切换的分支不存在")) return "notFound";
  if (message.includes("当前已经在这个分支上")) return "alreadyCurrent";
  if (message.includes("和要切换的分支冲突")) return "conflict";
  if (message.includes("另一个工作目录")) return "inUse";
  if (message.includes("找不到 git")) return "gitMissing";
  return "failed";
}

type LoadState = "loading" | "ready" | "error";

type BranchNotice = {
  tone: "success" | "error";
  text: string;
};

export type GitBranchSectionProps = {
  projectPath: string | undefined;
};

/**
 * Local branch list with "new branch" and "switch" actions. It lives inside
 * the version-history panel, so the badge keeps its single click target.
 * Every git command runs in host-core; this component only sends the name.
 */
export function GitBranchSection({ projectPath }: GitBranchSectionProps) {
  const { t } = useTranslation();
  const path = projectPath?.trim() || undefined;
  const pathRef = useRef(path);
  pathRef.current = path;
  const [state, setState] = useState<GitBranchesState | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingBranch, setPendingBranch] = useState<string | null>(null);
  const [notice, setNotice] = useState<BranchNotice | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (!path) {
      setState(null);
      setLoadState("error");
      return;
    }
    setLoadState("loading");
    try {
      const result = await api.gitBranches(path);
      if (pathRef.current !== path) return;
      setState(result);
      setLoadState("ready");
    } catch {
      // Not a repository, a remote project, or host unavailable: leave the
      // branch section out instead of guessing a branch.
      if (pathRef.current !== path) return;
      setState(null);
      setLoadState("error");
    }
  }, [path]);

  useEffect(() => {
    setCreating(false);
    setName("");
    setNotice(null);
    setPendingBranch(null);
    setBusy(false);
    void load();
  }, [load]);

  if (!path || loadState === "error") return null;

  const createBranch = async (): Promise<void> => {
    const trimmed = name.trim();
    if (!trimmed || busy || !path) return;
    setBusy(true);
    setNotice(null);
    try {
      const next = await api.gitCreateBranch(path, trimmed);
      if (pathRef.current !== path) return;
      setState(next);
      setLoadState("ready");
      setCreating(false);
      setName("");
      setNotice({
        tone: "success",
        text: t("chat.gitBranches.created", { branch: trimmed }),
      });
      window.dispatchEvent(new Event(GIT_CHANGED_EVENT));
    } catch (error) {
      setNotice({ tone: "error", text: t(BRANCH_ISSUE_KEY[gitBranchIssue(error)]) });
    } finally {
      if (pathRef.current === path) setBusy(false);
    }
  };

  const switchTo = async (branch: string): Promise<void> => {
    if (busy || !path) return;
    setBusy(true);
    setPendingBranch(branch);
    setNotice(null);
    try {
      const next = await api.gitSwitchBranch(path, branch);
      if (pathRef.current !== path) return;
      setState(next);
      setLoadState("ready");
      setNotice({
        tone: "success",
        text: t("chat.gitBranches.switched", { branch }),
      });
      window.dispatchEvent(new Event(GIT_CHANGED_EVENT));
    } catch (error) {
      setNotice({ tone: "error", text: t(BRANCH_ISSUE_KEY[gitBranchIssue(error)]) });
    } finally {
      if (pathRef.current === path) {
        setBusy(false);
        setPendingBranch(null);
      }
    }
  };

  return (
    <section className="composer-git-branches" aria-label={t("chat.gitBranches.title")}>
      <div className="composer-git-branches-head">
        <span className="composer-git-branches-title">{t("chat.gitBranches.title")}</span>
        {state ? (
          state.current ? (
            <code className="composer-git-branches-current" title={state.current}>
              {state.current}
            </code>
          ) : (
            <span className="composer-git-branches-current composer-git-branches-detached">
              {t("chat.gitBranches.detached")}
            </span>
          )
        ) : null}
        {loadState === "ready" ? (
          <button
            type="button"
            className="composer-git-branches-new"
            aria-expanded={creating}
            disabled={busy}
            onClick={() => {
              setCreating((value) => !value);
              setNotice(null);
            }}
          >
            {t("chat.gitBranches.create")}
          </button>
        ) : null}
      </div>

      {loadState === "loading" ? (
        <p className="composer-git-branches-state">{t("chat.gitBranches.loading")}</p>
      ) : null}

      {creating ? (
        <form
          className="composer-git-branches-form"
          onSubmit={(event) => {
            event.preventDefault();
            void createBranch();
          }}
        >
          <input
            className="composer-git-branches-input"
            value={name}
            maxLength={200}
            autoFocus
            disabled={busy}
            placeholder={t("chat.gitBranches.namePlaceholder")}
            aria-label={t("chat.gitBranches.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="submit"
            className="composer-git-branches-submit"
            disabled={busy || name.trim().length === 0}
          >
            {busy ? t("chat.gitBranches.creating") : t("chat.gitBranches.createAndSwitch")}
          </button>
          <button
            type="button"
            className="composer-git-branches-cancel"
            disabled={busy}
            onClick={() => {
              setCreating(false);
              setName("");
              setNotice(null);
            }}
          >
            {t("chat.gitBranches.cancel")}
          </button>
        </form>
      ) : null}

      {notice ? (
        <p
          className={`composer-git-branches-notice ${notice.tone === "error" ? "composer-git-branches-notice-error" : ""}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      ) : null}

      {state && loadState === "ready" ? (
        state.branches.length === 0 ? (
          <p className="composer-git-branches-state">{t("chat.gitBranches.empty")}</p>
        ) : (
          <ul className="composer-git-branches-list">
            {state.branches.map((branch) => {
              const isCurrent = !state.detached && branch === state.current;
              return (
                <li className="composer-git-branches-row" key={branch}>
                  <span className="composer-git-branches-name" title={branch}>
                    {branch}
                  </span>
                  {isCurrent ? (
                    <span className="composer-git-branches-badge">
                      {t("chat.gitBranches.current")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="composer-git-branches-switch"
                      disabled={busy}
                      onClick={() => void switchTo(branch)}
                    >
                      {pendingBranch === branch
                        ? t("chat.gitBranches.switching")
                        : t("chat.gitBranches.switch")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )
      ) : null}
    </section>
  );
}