> [!FOCUS] 核心抽象
> A2UI v1.0 的协议核心只有四根支柱：**Surface（画布容器）**、**扁平邻接表（组件结构）**、**JSON Pointer Data Model（双向响应式状态）** 与 **双向函数 RPC（客户端安全校验 + 远端动态回调）**。

---

## 1. 协议演进：从 v0.8（已废弃）到 v1.0（现行标准）

网络上大量早期示例仍停留在已废弃的 v0.8；实际落地必须以 **v1.0** 为准，核心变化如下：

| 演进维度 | **v0.8（已废弃）** | **v0.9 / v0.9.1（过渡版）** | **v1.0（现行稳定标准）** |
|---|---|---|---|
| **MIME 类型** | `application/json+a2ui` | `application/json+a2ui` | 规范化为 **`application/a2ui+json`** |
| **核心消息名** | `beginRendering` / `surfaceUpdate` / `dataModelUpdate` / `userAction` | 重命名为 `createSurface` / `updateComponents` / `updateDataModel` / `action` | 保留 v0.9 命名，**支持在 `createSurface` 单帧内联初始 `components` 与 `dataModel`**，并新增双向 RPC 信封 |
| **指令前缀隔离** | 裸键 `path` / `call` / `checks`（易与业务属性冲突） | 沿用裸键 | **引入 `@` 保留前缀**（`@path` / `@call` / `@index` / `@catalogId` / `@metadata` / `@accessibility` / `@checks`），字面 `@` 键用 `@@` 转义 |
| **目录（Catalog）能力** | 单 Surface 绑定单一 Catalog | 同左 | **支持单 Surface 混编多个 Catalog**（组件级 `@catalogId` 覆盖 Surface 默认 `catalogId`） |
| **双向函数调用** | 仅客户端局部函数 + 单向 `userAction` | 客户端函数与本地校验 | **正式双向 RPC**：`callRendererFunction` ↔ `rendererFunctionResponse`、`callAgentFunction` ↔ `agentFunctionResponse` |
| **主题与命名规范** | `createSurface` 携带 `theme` / `primaryColor` | 仍保留部分主题字段 | **彻底移除 `theme` 与 `primaryColor`**（布局与品牌解耦）；全部组件/函数/ID 强制符合 **Unicode UAX #31** 标识符规范（如用 `user_card` 替代 `user-card`） |

---

## 2. 完整双工信封协议：6 种下行 + 4 种上行消息

每一条 A2UI v1.0 线缆消息都是一个带 `"version": "1.0"` 的 JSON 信封对象，且**严格只包含一个消息键**：

```mermaid
sequenceDiagram
    participant A as Agent 服务端
    participant R as 客户端 Native Renderer
    participant U as 人类用户

    A->>R: 1. createSurface（创建画布，可单帧内联初始组件与数据）
    A->>R: 2. updateComponents（增量推送扁平组件邻接表，必含 id="root"）
    A->>R: 3. updateDataModel（按 JSON Pointer 注入或替换状态数据）
    R->>U: 渐进式渲染原生组件树

    U->>R: 输入表单字段（如邮箱、勾选框）
    Note over R: 本地 0 延迟双向写入 Data Model + 执行 @checks 本地校验（不调 LLM）

    U->>R: 点击提交按钮 / 触发需远端查询的控件
    alt 常规表单提交（Event Action）
        R->>A: 4a. action（携带事件名 + 已解析的 @path 数据快照）
    else 渲染端异步调用远端函数（v1.0 RPC）
        R->>A: 4b. callAgentFunction（带 invocationId）
        A-->>R: agentFunctionResponse（返回 value 或 error）
    end

    opt Agent 主动调用客户端能力（v1.0 RPC）
        A->>R: callRendererFunction（受 Catalog allowedCallers 校验）
        R-->>A: rendererFunctionResponse（返回 value 或 error）
    end

    opt 客户端状态/校验异常
        R->>A: error（如 INTEGRITY_ERROR / 校验失败）
    end

    A->>R: 5. deleteSurface（销毁画布，释放 surfaceId 供复用）
```

> [!WARNING] 两个容易踩坑的状态不变量
> 1. **`surfaceId` 唯一且配置不可变**：对已激活的 `surfaceId` 重复发 `createSurface` 会直接报 `INTEGRITY_ERROR`；创建后默认 `catalogId` 固定，如需更改必须先 `deleteSurface` 再重建；
> 2. **删键必须显式传 `null`**：v1.0 的 `updateDataModel` 强制要求携带 `value` 字段，省略会触发 Schema 校验失败——删除某个路径的键需显式设置 `"value": null`。

---

## 3. 扁平邻接表 + 双向数据绑定（真实 v1.0 报文示例）

为什么不直接用嵌套 JSON 表达组件树？因为深层嵌套 JSON 在流式生成时极易括号错位、难以局部打补丁。A2UI 将组件树压平为**一维数组 + `ComponentId` 引用**：`createSurface` 会隐式创建不可修改的 `Surface` 根容器（固定引用 `"child": "root"`），模型只需提供 `"id": "root"` 的入口组件即可挂载整棵树。

下面是一个符合 v1.0 规范的联系表单 JSONL 流（已精简展示核心结构）：

```jsonl
{"version":"1.0","createSurface":{"surfaceId":"contact_form_1","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}
{"version":"1.0","updateComponents":{"surfaceId":"contact_form_1","components":[
  {"id":"root","component":"Card","child":"form_col"},
  {"id":"form_col","component":"Column","children":["title","email_field","submit_btn"]},
  {"id":"title","component":"Text","text":"## 联系我们"},
  {"id":"email_field","component":"TextField","label":"邮箱","value":{"@path":"/contact/email"},"@checks":[
    {"condition":{"@call":"required","args":{"value":{"@path":"/contact/email"}}},"message":"邮箱不能为空"},
    {"condition":{"@call":"email","args":{"value":{"@path":"/contact/email"}}},"message":"邮箱格式不正确"}
  ]},
  {"id":"submit_label","component":"Text","text":"提交表单"},
  {"id":"submit_btn","component":"Button","child":"submit_label","variant":"primary","action":{
    "event":{"name":"submitContact","context":{"email":{"@path":"/contact/email"}}}
  }}
]}}
{"version":"1.0","updateDataModel":{"surfaceId":"contact_form_1","path":"/contact","value":{"email":"alice@example.com"}}}
```

### 双向绑定与列表模板作用域
- **根作用域与双向写回**：`{"@path": "/contact/email"}` 使用标准 RFC 6901 JSON Pointer。用户在 `TextField` 打字时，Renderer 直接就地更新本地 Data Model（即使路径初始不存在也会自动创建），并实时驱动 `@checks` 重新求值，**完全不需要每次按键都请求大模型**。
- **集合模板相对路径 + `@index`**：当 `List` / `Column` 使用动态模板渲染数组（如 `/items`）时，子组件里的相对路径（如 `{"@path": "title"}`）自动解析为 `/items/0/title`、`/items/1/title`；同时内置系统函数 `{"@call": "@index"}` 返回当前 0-based 迭代序号。
- **`@` 保留键防碰撞**：任何未被协议识别的单 `@` 键都会直接被校验器拒绝（`INVALID_RESERVED_KEY`）；如果业务字典真的需要字面量 `@type` 键，必须写成 `"@@type"` 转义，从而彻底消除普通对象含 `"path"` / `"call"` 字段被误判的隐患。

---

## 4. Basic Catalog v1.0 能力基线

开箱即用的 Basic Catalog 定义了 **18 个跨端基础组件** 与 **15 个安全客户端函数**：

| 分类 | Basic Catalog v1.0 清单 |
|---|---|
| **展示与媒体（5）** | `Text`（支持轻量 Markdown，v1.0 用 `#`~`#####` 替代旧 `h1`~`h5` 变体）、`Image`、`Icon`、`Video`（含 `posterUrl`）、`AudioPlayer` |
| **布局与容器（7）** | `Row`、`Column`、`List`、`Card`、`Tabs`、`Divider`、`Modal` |
| **表单与交互（6）** | `Button`（`primary` / `borderless`）、`TextField`（含 `placeholder`）、`CheckBox`、`DateTimeInput`、`ChoicePicker`、`Slider`（含 `steps`） |
| **内置函数（15）** | **上下文**：`@index`；**校验**：`required`、`regex`（受安全检查的受限正则方言防 ReDoS）、`length`、`numeric`、`email`；**格式化**：`formatString`、`formatNumber`、`formatCurrency`、`formatDate`、`pluralize`；**逻辑**：`and`、`or`、`not`；**动作**：`openUrl`（强制 `"requiresUserActivation": true` 防静默弹窗跳转） |

> [!NOTE] 延伸阅读
> - 看完整「餐厅推荐卡片 + 带 `@checks` 校验的预订 `Modal` 对话框 + React SDK 接入」实战代码 → [2.1 实战示例：卡片、Modal 对话框与 React 接入](#/a2ui/protocol-and-dataflow/examples)
> - 了解如何用 Express DSL 压缩 ~3 倍输出 Token，以及与 A2A / AG-UI / MCP 的集成细节 → [03 · Catalog 治理、Express 推理格式与协议协同](#/a2ui/catalog-inference-ecosystem)
