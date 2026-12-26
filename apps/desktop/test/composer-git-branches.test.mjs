import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { readComposerModule, readMainModule } from "./helpers/source-contracts.mjs";

/*
 * 面板里的「新建分支 / 切换分支」：协议、IPC、数据层与界面契约。
 * 界面只显示用户能懂的名字与状态，错误统一映射成中文句子，不把 git 命令输出透给用户。
 */
const section = await readComposerModule("GitBranchSection.tsx");
const panel = await readComposerModule("GitHistoryPanel.tsx");
const gitIpc = await readMainModule("ipc/git-ipc.ts");
const readSource = (path) =>
  readFile(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const protocol = await readSource("../../../packages/shared/src/protocol.ts");
const workspaceTypes = await readSource("../../../packages/shared/src/types/workspace.ts");
const api = await readSource("../src/lib/api.ts");
const styles = await readSource("../src/styles/composer.css");
const Root = fileURLToPath(new URL("..", import.meta.url));
const readLocale = (dir) =>
  readSource(`../../../packages/i18n/src/locales/${dir}/index.ts`);

const LOCALES = ["de", "en", "es", "fr", "ko", "pt-BR", "tr", "zh-CN", "zh-TW"];
const KEYS = [
  "title",
  "current",
  "detached",
  "loading",
  "empty",
  "create",
  "namePlaceholder",
  "createAndSwitch",
  "cancel",
  "creating",
  "switching",
  "switch",
  "switched",
  "created",
  "invalidName",
  "exists",
  "notFound",
  "alreadyCurrent",
  "conflict",
  "inUse",
  "notGit",
  "remote",
  "gitMissing",
  "failed",
];

test("协议、类型、IPC 与数据层都接通了分支通道", () => {
  assert.match(protocol, /gitBranches: "xueer\/git\/branches"/);
  assert.match(protocol, /gitCreateBranch: "xueer\/git\/createBranch"/);
  assert.match(protocol, /gitSwitchBranch: "xueer\/git\/switchBranch"/);
  assert.match(workspaceTypes, /export type GitBranchesState = \{[\s\S]*?current: string \| null;[\s\S]*?branches: string\[\];[\s\S]*?detached: boolean;/);
  assert.match(gitIpc, /registrar\.handle\(IPC\.invoke\.gitBranches/);
  assert.match(gitIpc, /registrar\.handle\(IPC\.invoke\.gitCreateBranch/);
  assert.match(gitIpc, /registrar\.handle\(IPC\.invoke\.gitSwitchBranch/);
  assert.match(gitIpc, /host\(\)\.call\("git\.branches"/);
  assert.match(gitIpc, /host\(\)\.call\("git\.createBranch"/);
  assert.match(gitIpc, /host\(\)\.call\("git\.switchBranch"/);
  assert.match(api, /gitBranches: \(projectPath: string\) =>\s*invoke<GitBranchesState>\(IPC\.invoke\.gitBranches/);
  assert.match(api, /gitCreateBranch: \(projectPath: string, name: string\) =>\s*invoke<GitBranchesState>\(IPC\.invoke\.gitCreateBranch/);
  assert.match(api, /gitSwitchBranch: \(projectPath: string, name: string\) =>\s*invoke<GitBranchesState>\(IPC\.invoke\.gitSwitchBranch/);
});

test("历史面板顶部渲染分支区，新建与切换都走真实接口", () => {
  assert.match(panel, /import \{ GitBranchSection \} from "\.\/GitBranchSection";/);
  assert.match(panel, /<GitBranchSection projectPath=\{projectPath\} \/>/);
  assert.match(section, /await api\.gitBranches\(path\)/);
  assert.match(section, /await api\.gitCreateBranch\(path, trimmed\)/);
  assert.match(section, /await api\.gitSwitchBranch\(path, branch\)/);
  // 成功后刷新状态并通知徽标同步刷新。
  assert.match(section, /setState\(next\);[\s\S]*?window\.dispatchEvent\(new Event\(GIT_CHANGED_EVENT\)\)/);
  // 读取失败时不编造分支，整块不渲染。
  assert.match(section, /if \(!path \|\| loadState === "error"\) return null;/);
  // 新建分支需要显式提交表单；切换只调用切换接口，不偷偷新建。
  assert.match(section, /onSubmit=\{\(event\) => \{\s*event\.preventDefault\(\);\s*void createBranch\(\);/);
  assert.match(section, /onClick=\{\(\) => void switchTo\(branch\)\}/);
  assert.doesNotMatch(section, /["']main["']/);
  assert.match(styles, /\.composer-git-branches \{/);
  assert.match(styles, /\.composer-git-branches-list \{[\s\S]*?overflow-y: auto/);
});

test("9 个语言都有同一组 chat.gitBranches key，中文直白无 git 术语", async () => {
  for (const dir of LOCALES) {
    const locale = await readLocale(dir);
    assert.ok(locale.includes("gitBranches"), `${dir} 缺少 gitBranches`);
    for (const key of KEYS) {
      assert.match(
        locale,
        new RegExp(`["']?${key}["']?:`),
        `${dir} 缺少 gitBranches.${key}`,
      );
    }
  }
  const zhCN = await readLocale("zh-CN");
  for (const line of [
    'title: "分支"',
    'create: "新建分支"',
    'createAndSwitch: "创建并切换"',
    'switch: "切换"',
    'switched: "已切换到分支 {{branch}}"',
    'created: "已新建并切换到分支 {{branch}}"',
    'alreadyCurrent: "当前已经在这个分支上。"',
  ]) {
    assert.ok(zhCN.includes(line), `中文缺少文案：${line}`);
  }
  const branchBlock = zhCN.slice(
    zhCN.indexOf("gitBranches:"),
    zhCN.indexOf("untitledTask"),
  );
  assert.doesNotMatch(branchBlock, /HEAD|commit-tree|reset|\bref\b/i);
});

test("分支区真实渲染首帧是加载态，且错误映射覆盖宿主的每种失败", async () => {
  const server = await createServer({
    root: Root,
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    esbuild: { jsx: "automatic" },
    appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "silent",
    plugins: [
      {
        name: "git-branch-api-stub",
        enforce: "pre",
        resolveId(source) {
          return source.endsWith("/lib/api") ? "\0git-branch-api" : null;
        },
        load(id) {
          if (id !== "\0git-branch-api") return null;
          return [
            "export const api = {",
            "  gitBranches: async () => ({ current: null, branches: [], detached: false }),",
            "  gitCreateBranch: async () => ({ current: null, branches: [], detached: false }),",
            "  gitSwitchBranch: async () => ({ current: null, branches: [], detached: false }),",
            "};",
          ].join("\n");
        },
      },
    ],
  });
  try {
    const i18n = createInstance();
    await i18n.init({
      lng: "en",
      resources: {
        en: {
          translation: {
            chat: {
              gitBranches: {
                title: "Branches",
                loading: "Loading branches…",
              },
            },
          },
        },
      },
    });
    const { GitBranchSection, gitBranchIssue } = await server.ssrLoadModule(
      "/src/features/chat/composer/GitBranchSection.tsx",
    );
    assert.equal(gitBranchIssue(new Error("当前项目不是 git 仓库")), "notGit");
    assert.equal(gitBranchIssue(new Error("远程项目暂不支持切换分支")), "remote");
    assert.equal(gitBranchIssue(new Error("分支名称不符合规则")), "invalidName");
    assert.equal(gitBranchIssue(new Error("这个分支已经存在")), "exists");
    assert.equal(gitBranchIssue(new Error("要切换的分支不存在")), "notFound");
    assert.equal(gitBranchIssue(new Error("当前已经在这个分支上")), "alreadyCurrent");
    assert.equal(gitBranchIssue(new Error("当前有未提交的改动，和要切换的分支冲突")), "conflict");
    assert.equal(gitBranchIssue(new Error("这个分支正在另一个工作目录中使用，无法切换")), "inUse");
    assert.equal(gitBranchIssue(new Error("找不到 git 可执行文件，请确认已安装 git")), "gitMissing");
    assert.equal(gitBranchIssue(new Error("something else")), "failed");

    const markup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(GitBranchSection, { projectPath: "/tmp/demo" }),
      ),
    );
    const visibleText = markup.replace(/<[^>]*>/g, " ");
    assert.match(visibleText, /Branches/);
    assert.match(visibleText, /Loading branches/);
  } finally {
    await server.close();
  }
});