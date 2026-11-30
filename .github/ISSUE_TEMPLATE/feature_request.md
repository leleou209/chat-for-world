---
name: Feature Request / 功能建议
about: Propose a new feature, protocol improvement, or Mod capability / 提出新功能、协议优化或 Mod 扩展建议
title: "[Feature] "
labels: enhancement
assignees: ""
---

### 背景与痛点 / Problem & Motivation
你想解决什么问题？为什么现有能力无法满足？
What problem does this solve, and why do existing features or Mods not cover it?

### 建议方案 / Proposed Solution
简要描述期望的交互、API 或配置方式。
Describe the behavior, API, or configuration you envision.

### 归属层级判断 / Scope & Layer
你认为该能力最适合放在哪一层？
- [ ] Level 0 核心通信协议（Registry / Signal / Relay / Mux / E2EE）
- [ ] Level 1 系统内核件（多核拓扑 / 服务器集群 / 大服评分墙）
- [ ] Level 2 扩展 Mod（内置件 / Linux 本地热载件 / Remote Interface Mod）
- [ ] 客户端 UI / 跨端体验（Desktop / Mobile / Console）
- [ ] 部署与运维工具链（Docker / Cloudflare / CI）

### 隐私与架构约束评估 / Privacy & Architecture Check
- [ ] 遵守服务端零明文铁律（或如离开端到端域，接受 `trustLevel: 'yellow'` 透明披露）
- [ ] 如涉及服务端代码，保持 `server/src/**` 零 `node:` 静态依赖（双底座兼容）
- [ ] 遵守 `多核服务器` 与 `服务器集群` 的边界隔离

### 补充说明 / Additional Context
可附上相关设计草图、对标参考或测试场景。
