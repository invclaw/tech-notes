> [!FOCUS] 从协议到可运行实战
> 本页给出符合 **A2UI v1.0** 规范的三个端到端实战片段：**单帧生成餐厅推荐卡片（`Card`）**、**带本地校验的预订对话框（`Modal` + `@checks` → `action` 回传 → `updateDataModel` 增量刷新）**，以及 **React 官方 SDK 渲染接入**。

---

## 1. 实战一：单帧生成「餐厅推荐卡片（`Card`）」

先看扁平邻接表拼出的真实树形拓扑（所有节点 ID 严格遵循 UAX #31，不含连字符）：

```mermaid
flowchart TD
    Root["root (Card)"] --> Col["card_col (Column)"]
    Col --> Img["cover_img (Image)<br/>@path: /restaurant/image"]
    Col --> HRow["header_row (Row · spaceBetween)"]
    Col --> RRow["rating_row (Row)"]
    Col --> Btn["detail_btn (Button · primary)<br/>action: viewDetail"]
    HRow --> Name["name_text (Text · formatString ###)"]
    HRow --> Price["price_text (Text · caption)"]
    RRow --> Star["star_icon (Icon · star)"]
    RRow --> Rate["rating_text (Text · formatString)"]
```

v1.0 支持在一条 **`createSurface`** 内同时内联 `components` 与初始 `dataModel`，单帧即可画出完整卡片：

```json
{
  "version": "1.0",
  "createSurface": {
    "surfaceId": "restaurant_card_1",
    "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    "components": [
      { "id": "root", "component": "Card", "child": "card_col" },
      { "id": "card_col", "component": "Column", "children": ["cover_img", "header_row", "rating_row", "detail_btn"] },
      { "id": "cover_img", "component": "Image", "url": { "@path": "/restaurant/image" }, "fit": "cover" },
      { "id": "header_row", "component": "Row", "justify": "spaceBetween", "align": "center", "children": ["name_text", "price_text"] },
      { "id": "name_text", "component": "Text", "text": { "@call": "formatString", "args": { "value": "### ${/restaurant/name}" } } },
      { "id": "price_text", "component": "Text", "text": { "@path": "/restaurant/price" }, "variant": "caption" },
      { "id": "rating_row", "component": "Row", "align": "center", "children": ["star_icon", "rating_text"] },
      { "id": "star_icon", "component": "Icon", "name": "star" },
      { "id": "rating_text", "component": "Text", "text": { "@call": "formatString", "args": { "value": "${/restaurant/rating} · ${/restaurant/reviews} 条评价" } }, "variant": "caption" },
      { "id": "detail_btn_label", "component": "Text", "text": "查看菜单" },
      {
        "id": "detail_btn",
        "component": "Button",
        "child": "detail_btn_label",
        "variant": "primary",
        "action": {
          "event": {
            "name": "viewDetail",
            "context": { "restaurantId": { "@path": "/restaurant/id" } }
          }
        }
      }
    ],
    "dataModel": {
      "restaurant": {
        "id": "rest_042",
        "name": "云海日料",
        "price": "¥280/人",
        "rating": 4.9,
        "reviews": 328,
        "image": "https://example.com/sushi.jpg"
      }
    }
  }
}
```

---

## 2. 实战二：带本地校验的「预订对话框（`Modal`）」完整闭环

Basic Catalog 原生提供 **`Modal`** 组件，通过两个 ID 指针解耦触发器与内容：
- **`trigger`**：页面上的入口按钮，点击后由客户端原生弹出对话框（**0 网络请求**）；
- **`content`**：弹窗内渲染的表单树，支持 `@path` 双向绑定与 `@checks` 本地校验。

### Step 1：Agent 下发带 `Modal` 的界面
```json
{
  "version": "1.0",
  "createSurface": {
    "surfaceId": "booking_demo",
    "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    "components": [
      { "id": "root", "component": "Column", "children": ["status_banner", "booking_modal"] },
      { "id": "status_banner", "component": "Text", "text": { "@path": "/booking/statusText" } },
      { "id": "booking_modal", "component": "Modal", "trigger": "open_modal_btn", "content": "modal_body" },
      { "id": "open_modal_label", "component": "Text", "text": "立即预订" },
      { "id": "open_modal_btn", "component": "Button", "child": "open_modal_label", "variant": "primary" },
      { "id": "modal_body", "component": "Column", "children": ["modal_title", "guest_name", "guest_count", "confirm_btn"] },
      { "id": "modal_title", "component": "Text", "text": "## 预订云海日料" },
      {
        "id": "guest_name",
        "component": "TextField",
        "label": "预订人姓名",
        "placeholder": "请输入姓名",
        "value": { "@path": "/booking/guestName" },
        "@checks": [
          {
            "condition": { "@call": "required", "args": { "value": { "@path": "/booking/guestName" } } },
            "message": "请填写预订人姓名"
          }
        ]
      },
      { "id": "guest_count", "component": "Slider", "label": "用餐人数", "min": 1, "max": 8, "value": { "@path": "/booking/guests" } },
      { "id": "confirm_label", "component": "Text", "text": "确认预订" },
      {
        "id": "confirm_btn",
        "component": "Button",
        "child": "confirm_label",
        "variant": "primary",
        "action": {
          "event": {
            "name": "confirmBooking",
            "context": {
              "guestName": { "@path": "/booking/guestName" },
              "guests": { "@path": "/booking/guests" }
            }
          }
        }
      }
    ],
    "dataModel": {
      "booking": { "statusText": "点击下方按钮开始预订", "guestName": "", "guests": 2 }
    }
  }
}
```

### Step 2：用户点「确认预订」→ 客户端解析 `@path` 回传 `action`
用户填完姓名与人数（全程在本地 0 延迟更新 Data Model 并校验）点击确认后，Renderer 自动回发：
```json
{
  "version": "1.0",
  "action": {
    "name": "confirmBooking",
    "surfaceId": "booking_demo",
    "sourceComponentId": "confirm_btn",
    "timestamp": "2026-12-16T09:35:00Z",
    "context": { "guestName": "张三", "guests": 4 }
  }
}
```

### Step 3：Agent 仅发一条 `updateDataModel` 原地无闪烁刷新
后端完成订座后，无需重发组件树，只推一行数据增量即可更新界面：
```json
{
  "version": "1.0",
  "updateDataModel": {
    "surfaceId": "booking_demo",
    "path": "/booking/statusText",
    "value": "预订成功！已为 **张三（4 位）** 保留今晚 19:00 桌号 A12。"
  }
}
```

---

## 3. 实战三：前端如何把 JSON 渲染为原生组件（`@a2ui/react`）

```tsx
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import {
  MessageProcessor,
  basicCatalog,
  injectBasicCatalogStyles,
  type ActionPayload,
} from '@a2ui/web_core/v1_0';

injectBasicCatalogStyles();

// 1. 注册允许的白名单 Catalog，并接管按钮 action 回传
const processor = new MessageProcessor<ReactCatalogComponent>(
  [basicCatalog],
  (action: ActionPayload) => {
    fetch('/api/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: '1.0', action }),
    });
  },
);

// 2. 将流式收到的 A2UI 消息喂给 processor
await processor.processMessagesAsync([agentMessage]);

// 3. 在 React 中渲染所有活跃 Surface（Flutter/SwiftUI/Lit 换对应 SDK 即可）
{Array.from(processor.getSurfaces().values()).map((surface) => (
  <A2uiSurface key={surface.id} surface={surface} />
))}
```
