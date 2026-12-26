假设要把一张工单从「待处理」改为「已完成」。如果平台有工单接口，可以直接用工单 ID 更新。若只有网页，就定位对应行和按钮。若按钮只存在于远程桌面里，则需要观察窗口并验证操作后的画面。

## 目标系统提供哪种操作入口

| 场景特征 | 推荐方案 | 原因 |
|---|---|---|
| 目标系统有稳定 REST / GraphQL / CLI / MCP 接口 | **直接调 API / MCP** | 确定性最高、毫秒级、零视觉误差 |
| 仅有 Web 页面，无 API（后台、SaaS、文档站） | **Browser Use（AXTree 优先）** | 语义编号精准、省 90% Token、抗分辨率变化 |
| 网页内嵌复杂 Canvas / 地图 / 缺失无障碍属性 | **Browser Use + SoM 标注截图** | 视觉与结构互补 |
| 必须操作原生桌面软件、系统设置、跨多个非 Web 应用 | **Computer Use（虚拟桌面 + HITL）** | 唯一通用解法，配合独立虚拟桌面与人工接管守住安全 |

![Browser Use 与 Computer Use 架构与闭环对比](./assets/browser-computer-use-arch.svg)

## 浏览器和桌面环境分别能看见什么

两者本质都在跑同一个闭环：**感知（Perception）→ 定位（Grounding）→ 动作（Action）→ 校验（Verification）**，但在抽象层级、成本与稳定性上差异巨大：

| 对比维度 | Browser Use（浏览器级） | Computer Use（全桌面级） |
|---|---|---|
| **作用范围** | 仅限浏览器内的网页（Web App / SaaS） | 整个操作系统桌面（任意原生软件、弹窗、跨应用切换） |
| **主要感知输入** | **Accessibility Tree（无障碍树）** + 可选标注截图 | **整屏像素截图**（可选叠加 OS 辅助功能树） |
| **元素定位方式** | 语义引用编号（如 `ref="e12"`）或选择器 | 绝对像素坐标（如 `x=640, y=420`） |
| **底层控制通道** | CDP（Chrome DevTools Protocol）/ Playwright | OS 键鼠注入（Linux `xdotool`/`uinput`、macOS `CGEvent`、Win `SendInput`） |
| **Token 成本与速度** | **低成本、快**（文本树仅几千字，一次定位即中） | **成本高、较慢**（每步都要传高清图，常需多轮微调坐标） |
| **抗干扰稳定性** | 高（自动等待元素可点击，不受分辨率缩放影响） | 较脆弱（易受窗口遮挡、DPI 缩放、弹窗打断影响） |
| **典型隔离形态** | 独立 Headless/容器浏览器（如 [OpenClaw 沙箱浏览器](#/openclaw/security/sandbox-backends)） | 独立虚拟桌面容器 / 云桌面（`Xvfb` + `noVNC`/WebRTC，见 [沙箱技术全景](#/agent-sandbox/overview)） |

> [!TIP] 工程选型黄金法则（能轻则轻）
> **优先直接调 API / CLI → 没有 API 再用 Browser Use（AXTree 优先）→ 只有必须跨出浏览器操作桌面软件或 Canvas 画面时，才升级到纯视觉 Computer Use。**
>
> 如果场景不是“操作已有老界面”，而是让 Agent **反向动态生成安全可控的原生交互界面**给用户使用，请看镜像专题 → [A2UI：Agent 原生生成式 UI 协议](#/a2ui/overview)。
