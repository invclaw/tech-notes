以修复失败测试为例。训练数据可以直接给出一条正确的操作过程，也可以让模型尝试若干种修改，再用独立测试检查结果。前者教它模仿，后者提供一个比较不同做法的信号。

![大模型静态权重诞生全链路：从随机初始化到预训练、SFT、RLVR 沙箱强化学习与联合训练](./assets/post-training-pipeline.svg)

## 权重文件经过哪些训练阶段

硬盘上动辄几十到数百 GB 的 `.safetensors` 权重文件（外加 `config.json` 与 `tokenizer.json`），并非手写规则代码，而是数百亿至数千亿个浮点数在 GPU 集群上历经四个阶段迭代冻结的产物：

| 阶段 | 算力占比 | 训练目标与输入 | 产出能力边界 |
|---|---|---|---|
| **① 预训练（Pre-training）** | **90%+** | 从随机初始化白噪音出发，在数十万亿 Token 文本与代码上最小化下一个词预测误差（Next-Token Prediction） | 产出 **Base 基座权重**：将世界知识与代码模式压进矩阵，但只会续写，不懂多轮对话与工具调用 |
| **② 监督微调（SFT）** | ~1%–3% | 喂入人工或合成的高质量多轮“提问 → 思考 → 工具调用 → 回复”示范轨迹，做教师强制（Teacher Forcing）模仿 | 完成**格式冷启动**：学会 Chat Template、工具调用语法与基础推理范式；但缺乏失败纠错反馈，真实仓库遇陌生报错极易死循环 |
| **③ 沙箱强化学习（RLVR / GRPO）** | **5%–10%+（持续增长）** | 把模型直接放进真实代码/终端/桌面沙箱多轮试错，以**可验证环境真值**（单测通过、编译成功、状态断言）打分更新策略 | **真正内化 Agent 纪律**：自发学会并行调工具、遇到报错换策略、识别边界早停与抗幻觉 |
| **④ 剥离、量化与冻结导出** | <1% | 丢弃比权重本身大数倍的梯度与 AdamW 优化器状态，切分为 `.safetensors` 分片并可选校准量化为 FP8 / NVFP4 | 成为**只读静态权重文件**，交付给 [vLLM V1 / SGLang / TensorRT-LLM](#/inference-engines/three-engines-architecture) 承载线上高并发推理 |

## 模仿演示能解决多少问题

很多团队做垂直 Agent 微调时，习惯收集几万条成功轨迹直接跑 SFT，结果上线一跑就“照本宣科、一碰异常就懵”。根源在于监督学习与强化学习在**误差恢复分布**上的本质差异：

- **SFT 是离线静态模仿**：训练时每一步都喂标准示范上下文，模型从没见过“自己改错代码导致编译报错 50 行后该如何回滚排查”；一旦上线偏离示范轨迹一步，就会陷入级联错误（Compounding Errors）；
- **RLVR（Reinforcement Learning with Verifiable Rewards）是在线闭环试错**：模型自己采样出 8–16 条完整多轮轨迹，每条都在真实环境里跑完验证——**走通的那条被拉高概率，死循环或瞎编结论的那条被压低概率**，模型由此把“先查证再修改、报错就读堆栈、确认通过再结束”真正刻进参数权重里。

> [!NOTE] 如何判断改进从哪里来
> [系统提示词](#/system-prompts/four-agents-comparison)、[工具定义](#/system-prompts/builtin-tools)和模型训练都可能改变最终表现。仅凭提示词长短、工具格式或一次演示，无法反推模型使用了哪种训练方法。对照实验应固定任务、工具和验证条件。

## 下文对照的两套训练框架

在多轮任务中，采样器、训练器和工具环境要交换轨迹、奖励与模型权重。下表列出原笔记选用的代码版本，便于对照后文的采样和权重同步实现：

| 框架 | 源码核验基线 | 2026 架构路线与核心特征 | 代表定位 |
|---|---|---|---|
| **`verl`** | `volcengine/verl @ 9bdd3713`（`2026-11-24`） | **已完成 v1 重构**：退役旧版 `RayPPOTrainer` 与 `sharding_manager/`；统一训练后端抽象 `BaseEngine`（FSDP2 / Megatron / VeOmni / TorchTitan）+ 独立热同步层 `verl/checkpoint_engine/`（NCCL / NIXL / Mooncake / 稀疏 `delta_sharded`）+ `TransferQueue` 异步轨迹总线 + 状态机 `ToolAgentLoop` | **全生态通用模块化 RL 底座**：同时覆盖多种训练与推理后端，支持同步共置、异步共置与分离切卡三种模式 |
| **`slime`** | `THUDM/slime @ 79aa41a8`（`2026-11-06`） | **Megatron-LM + SGLang 垂直极致协同**：原生四模式权重热更新（CUDA IPC / 每 PP 组 NCCL / 磁盘 / 磁盘稀疏 Delta）、R3 MoE 路由回放、OPSM 负优势熔断、**协议代理式 TITO 引擎**（支持直接把 headless `ClaudeCodeHarness` / `CodexHarness` 放进 `E2BSandbox` 采轨迹） | **面向超大规模 MoE 与真实 Coding Agent 联合训练的垂直高性能栈** |
