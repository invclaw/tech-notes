```mermaid
flowchart TD
    A["识别示例版本"] --> B["核对消息结构"] --> C["检查目录和组件属性"] --> D["用当前客户端测试回传"]
```

## 各版本的字段与消息变化

网络上大量早期示例仍停留在已废弃的 v0.8；实际落地必须以 **v1.0** 为准，核心变化如下：

| 演进维度 | **v0.8（已废弃）** | **v0.9 / v0.9.1（过渡版）** | **v1.0（现行稳定标准）** |
|---|---|---|---|
| **MIME 类型** | `application/json+a2ui` | `application/json+a2ui` | 规范化为 **`application/a2ui+json`** |
| **核心消息名** | `beginRendering` / `surfaceUpdate` / `dataModelUpdate` / `userAction` | 重命名为 `createSurface` / `updateComponents` / `updateDataModel` / `action` | 保留 v0.9 命名，**支持在 `createSurface` 单帧内联初始 `components` 与 `dataModel`**，并新增双向 RPC 信封 |
| **指令前缀隔离** | 裸键 `path` / `call` / `checks`（易与业务属性冲突） | 沿用裸键 | **引入 `@` 保留前缀**（`@path` / `@call` / `@index` / `@catalogId` / `@metadata` / `@accessibility` / `@checks`），字面 `@` 键用 `@@` 转义 |
| **目录（Catalog）能力** | 单 Surface 绑定单一 Catalog | 同左 | **支持单 Surface 混编多个 Catalog**（组件级 `@catalogId` 覆盖 Surface 默认 `catalogId`） |
| **双向函数调用** | 仅客户端局部函数 + 单向 `userAction` | 客户端函数与本地校验 | **正式双向 RPC**：`callRendererFunction` ↔ `rendererFunctionResponse`、`callAgentFunction` ↔ `agentFunctionResponse` |
| **主题与命名规范** | `createSurface` 携带 `theme` / `primaryColor` | 仍保留部分主题字段 | **彻底移除 `theme` 与 `primaryColor`**（布局与品牌解耦）；全部组件/函数/ID 强制符合 **Unicode UAX #31** 标识符规范（如用 `user_card` 替代 `user-card`） |
