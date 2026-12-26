## 指令与工具的对应关系

```mermaid
flowchart LR
    A["找出任务要求"] --> B["找到对应的工具"]
    B --> C["核对参数与返回值"]
    C --> D["确认宿主是否允许"]
```

文件编辑约束通常跨越指令、工具 Schema 和宿主校验三层。旧文本、上下文片段或补丁格式由具体接口定义。

## 项目索引

| 项目 | 收录范围 |
|---|---|
| [Pi](#/system-prompts/samples/pi) | Pi 的基础提示词与文件读取、片段编辑、命令执行等内置工具的对应关系。 |
| [OpenCode](#/system-prompts/samples/opencode) | OpenCode 的通用提示词、模型专用模板及工具调用约束。 |
| [OpenClaw](#/system-prompts/samples/openclaw) | OpenClaw 的行为约束、工作区、记忆检索与渠道投递工具。 |
| [Codex](#/system-prompts/samples/codex) | Codex 的代码编辑规范、补丁格式、命令执行和任务协作接口。 |

这些材料是笔记所依据版本的摘录。实际请求还可能包含项目规则、环境信息、动态工具与扩展指令。核对线上行为时以对应版本和当次请求为准。
