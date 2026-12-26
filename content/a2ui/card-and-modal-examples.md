## 服务端如何描述餐厅卡片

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

## React 如何渲染这些组件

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
