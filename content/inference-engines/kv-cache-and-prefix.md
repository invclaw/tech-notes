第一轮发出「项目规则 + 已知日志 + 问题」，第二轮在尾部追加一段测试结果。若项目规则、编码和缓存条件相同，前面处理过的部分有机会复用。把时间戳放到最前面则可能让这段复用失效。

![三大推理引擎 KV Cache、Prefix Caching 与多级卸载架构深度对比](./assets/kv-cache-prefix-architectures.svg)

## 从哪里开始不能复用旧结果

自注意力层的依赖关系是一条**严格单向因果链**：位置 `i` 的隐藏态依赖 `0..i-1` 的全部 K/V，因此前缀缓存索引天然采用**链式哈希（Block-chained Hash）**或**前缀树（Radix Tree）**：

- 只要序列开头的第 100 个字节变了（比如在 System Prompt 顶部插入精确到秒的动态时间），从该块起后续所有块的父哈希与注意力分布全部失效，几万 Token 被迫冷启动全量重算；
- 这直接解释了上层工程的一系列硬法则：
  - [工业级 System Prompt 法则 1](#/system-prompts/engineering-principles)：静态指令置顶、动态环境与 `WorldState` 增量后置；
  - [Anthropic 显式 `cache_control` 断点](#/llm-protocols/anthropic-messages) 与 [OpenAI Responses 自动前缀缓存](#/llm-protocols/openai-responses)：前者需要显式标出写缓存水位与 5m/1h TTL，后者自动按前缀匹配并计费；
  - [DeepSeek Harness 带外协议扩展](#/deepseek-harness/wire-extensions)：绝不往提示词里塞遥测字段，改用独立 HTTP Header 保证零前缀污染；
  - [Pi 摘要主动关闭缓存写](#/pi/loop-and-compaction/history)：一次性压缩总结的 Prompt 永远不会再被下一轮复用，写缓存只会白白多付 Cache Write 溢价；
  - [OpenClaw 等 TTL 过期再修剪](#/openclaw/agent-loop/budget)：在热缓存期内盲目删改中间旧工具结果会破坏前缀连续性，反而导致缓存击穿。

## 三个引擎怎样组织前缀索引和内存池

为了解决显存碎片并实现跨请求零拷贝 KV 共享，三家引擎全部基于**分页物理池（Paged KV）**构建，但在前缀索引数据结构、混合架构支持与驱逐安全策略上走出了三种极具代表性的设计：

| 维度 | vLLM V1 (`9cd5cde`) | SGLang (`dacaf1d7`) | TensorRT-LLM `1.4.0rc5` (`e627ac85`) |
|---|---|---|---|
| **核心管理类** | `KVCacheManager` → `KVCacheCoordinator` → `BlockPool` | `UnifiedRadixCache`（`UnifiedTreeCore` / Rust 核）+ `ReqToTokenPool` / `TokenToKVPool` | C++ `KVCacheManager`（V1 默认）与新一代 C++ **`KVCacheManagerV2`**（经 nanobind 零拷贝绑定） |
| **前缀索引结构** | **链式定长块哈希** `hash_block_tokens(parent_hash, tokens, extra_keys)` 存入 `BlockHashToBlockMap` | **显式基数树**（`TreeNode` + `RadixKey`），命中边中间时调用 `_split_node` 动态裂变 | V1：`BlockManager` 共享前缀树 `mCachedBlocksRoot`；V2：**`BlockRadixTree`** 强制 **32 字节 SHA-256 链式哈希** |
| **多租户 / 多模态隔离** | `extra_keys` 自动混入多模态特征哈希、LoRA ID、`prompt_embeds` 哈希 | `RadixKey.extra_key` 隔离 LoRA Adapter、cache salt 与 cache version | `ReuseScope(loraId, salt)` + **密码学 SHA-256**（源码明示严禁换非密码学哈希，杜绝无明文二次比对时的跨租户碰撞泄漏） |
| **混合模型（Full + SWA + Mamba）** | **HMA**（`HybridKVCacheCoordinator`）：各组共享物理页池，以**单调递减固定点迭代**协商共同最长命中，支持 Mamba 打点与 COW | `UnifiedRadixCache` 单棵树统一承载 Full KV、SWA 与 Mamba 状态检查点；配合 `HybridReqToTokenPool` | V1：`WindowBlockManager` 按窗口分组 + SSM 池；V2：**`LifeCycleRegistry`** 统一建模为 `CacheGroupId`（支持 `REQUIRED` / `OPTIONAL` / `PRIVATE`） |
| **在途保护与驱逐策略** | **O(1) 侵入式双向链表 LRU**（`FreeKVCacheBlockQueue`）；释放时按**逆序**入队，保证**尾块先于公共前缀头块被驱逐** | `inc_lock_ref` / `dec_lock_ref` 沿父链锁定共享路径；最小堆按可插拔策略驱逐无子叶节点（默认 `LRU`，含 **`TLRUStrategy`** 按 TTFT 预算裁尾、`StateCostStrategy`） | V1：两阶段 **claim-then-onboard** 防批内互逐 + `LRUEvictionPolicy` 支持**层级 × 业务保留优先级**二维队列；V2：`EvictionController` 统一管控 |

> [!TIP] 看懂三种前缀索引的工程取舍
> - **vLLM V1（链式块哈希）**：实现最轻量，查表和驱逐全部严格 `O(1)`，且天然适配 HMA 多异构注意力组；代价是命中粒度受限于固定 `block_size`（常见 16 tokens），对非对齐细粒度分叉略逊于显式树（通过 `cache_aware_window` 排序和 Mamba `partial_hash_hits_enabled` 弥补）。
> - **SGLang（显式基数树）**：天然把整个多轮/多分支会话家族（如 Tree-of-Thought 或并行子 Agent 探索）组织成一棵可见的树，配合 `LPM` 调度和 `TLRUStrategy` 能把前缀局部性压榨到极致；高 QPS 下的 Python 树分裂开销已通过 `rust_tree_core` 缓解。
> - **TensorRT-LLM V2（C++ SHA-256 基数树）**：同时拿下 C++ 低开销、企业级多租户密码学安全（不依赖明文二次比对也不怕哈希碰撞串数据）以及按业务优先级锁住热点系统提示词（`KvCacheRetentionConfig`）的能力。
