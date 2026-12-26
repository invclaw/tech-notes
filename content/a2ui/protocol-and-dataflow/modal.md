```mermaid
flowchart TD
    A["打开预订弹窗"] --> B["修改人数与日期"] --> C["在客户端校验字段"] --> D["提交动作并接收更新"]
```

## 弹窗状态、表单校验与提交事件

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
