DeepSeek Harness 用插件组装服务。模型发出一次文件读取请求时，工具可以保持相同的接口，由当前作用域决定实际访问哪个文件系统。

![DeepSeek Harness 一切皆插件与 Cordis 架构全景](./assets/dsh-arch.svg)

## 插件职责与能力绑定

| 生命周期 | 关键状态 | 关联模块 |
|---|---|---|
| 启动 | 文件服务依赖就绪状态 | 插件注册、注入与作用域 |
| 推理 | 模型的工具调用决策 | 一次 Step 的输入与输出 |
| 执行 | 文件系统可见范围 | 文件能力的具体实现与沙箱 |
| 恢复 | 历史调用与输出 | 事件日志和装配出的上下文 |

## 服务注册与执行权限

服务注册失败会导致工具不可见。已注册的工具返回访问拒绝时，故障范围主要涉及能力提供者和执行权限。

项目源码见 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)。相关对照见 [Agent 运行时架构](#/agent-runtime/architectures)。
