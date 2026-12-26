import type { ChangelogEntry } from "./changelog.js";

/**
 * 当前版本线（2.1.x）的更新说明。
 *
 * 只保留当前版本线：旧的版本不再随应用加载，需要时从 Git 历史查看。
 */
export const zhCNEntries: ChangelogEntry[] = [
  {
    version: "2.1.0",
    date: "2026-12-27",
    highlights: [
      "【新功能·新建与切换分支】版本历史面板顶部新增分支区，可以直接查看本地分支、新建分支并切换，也可以切回已有分支；未提交的改动有冲突时会明确拒绝，不会覆盖你的工作。",
      "【说明】当前版本线进入 2.1.x，继续支持 Pi 内核升级和 Pi 官方插件（npm 来源）的安装、卸载与启停。",
    ],
  },
];