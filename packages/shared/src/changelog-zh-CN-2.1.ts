import type { ChangelogEntry } from "./changelog.js";

/**
 * 当前版本线（2.1.x）的更新说明。
 *
 * 只保留当前版本线：旧的版本不再随应用加载，需要时从 Git 历史查看。
 */
export const zhCNEntries: ChangelogEntry[] = [
  {
    version: "2.1.3",
    date: "2026-12-27",
    highlights: [
      "【修复·Pi 插件装完整】以前安装 Pi 官方插件只加载了扩展入口，插件自带的技能（skills）和提示词模板（prompts）被丢掉了，装完总觉得少东西。现在这些技能会进入雪儿的技能目录、模型能自己调用，提示词会出现在输入框斜杠菜单里；比如 pi-subagents 装好后就能直接用 council-mode 技能和 /council、/review-loop 等命令。",
      "【说明】安装位置保持不变（仍在用户目录下的 .xueer/agent，和程序装在哪个盘无关）；已安装的插件重新打开雪儿后自动生效。",
    ],
  },
  {
    version: "2.1.1",
    date: "2026-12-27",
    highlights: [
      "【修复·Pi 插件】补齐扩展模型注册表接口，Pi 官方插件（例如 pi-subagents）创建子代理时不再因为缺少注册表方法而失败，雪儿插件市场与 Pi 插件市场继续互不冲突。",
    ],
  },
  {
    version: "2.1.0",
    date: "2026-12-27",
    highlights: [
      "【新功能·新建与切换分支】版本历史面板顶部新增分支区，可以直接查看本地分支、新建分支并切换，也可以切回已有分支；未提交的改动有冲突时会明确拒绝，不会覆盖你的工作。",
      "【说明】当前版本线进入 2.1.x，继续支持 Pi 内核升级和 Pi 官方插件（npm 来源）的安装、卸载与启停。",
    ],
  },
];