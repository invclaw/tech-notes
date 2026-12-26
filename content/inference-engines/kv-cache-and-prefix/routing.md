## 显存之外还能把 KV 放在哪里

单张 80GB/192GB GPU 扣除模型权重后，留给 KV Cache 的热显存非常有限。面对长程多轮 Agent（用户思考 30 秒或等待外部工具执行期间，会话 KV 若被驱逐，下一轮就会触发惨烈的全量重算），三家引擎均构建了 **L1 HBM → L2 Host DRAM → L3 分布式存储** 的分级卸载体系：

```mermaid
sequenceDiagram
    participant Sched as 调度器 / 前缀索引
    participant L1 as L1 GPU HBM 物理池
    participant L2 as L2 Host DRAM 固定页池
    participant L3 as L3 外部/分布式存储 (Mooncake/3FS/NIXL)
    participant GPU as GPU 前向计算流

    Sched->>L1: 1. 本地前缀匹配（未命中冷会话尾段）
    Sched->>L3: 2. 后台异步 Prefetch 查询远程块
    L3-->>L2: 3. 异步拉取至 Host DRAM（不阻塞热循环）
    loop 逐层流水线重叠（Layer 0 .. N-1）
        L2->>L1: H2D 异步回载第 i+1 层 KV
        GPU->>L1: 同步等待第 i 层就绪后执行 Attention 计算
    end
    Note over L1,L2: 写回策略权衡：write_through 降延迟但放大 PCIe 带宽；write_back 省带宽但突发驱逐易堆积
```

三家引擎的分级卸载落地差异如下：

- **SGLang `HiCache`（原生深度整合 L1/L2/L3）**：
  - 由 `HiCacheController` + `HostKVCache`（支持 `layer_first` / `page_first` / `page_unified` 布局）与 `StorageBackendFactory` 驱动，内置 **13 种 L3 后端**（`mooncake`、`nixl`、`hf3fs`、`aibrix`、`fast_file`、`seaweedfs` 等）并支持 `LMCacheUnifiedRadixCache` / `FlexKV`；
  - 亮点是通过 **`LayerDoneCounter`** 实现**逐层生产-消费异步回载**——算第 `i` 层时并行把第 `i+1` 层 KV 从 L2 拉回 L1，将 PCIe 搬运延迟隐藏在计算之后；支持 `write_through` 与 `write_back` 两种写策略。
- **vLLM V1 `KVConnectorBase_V1`（标准双角色解耦接口）**：
  - 将连接器严格拆分为 `KVConnectorRole.SCHEDULER`（`get_num_new_matched_tokens` 查远程命中）与 `KVConnectorRole.WORKER`（`start_load_kv` / `wait_for_layer_load` / `save_kv_layer` 嵌入前向流水线）；
  - 统一承载 `OffloadingConnector`、`LMCacheConnectorV1`、`MooncakeStoreConnector`、`HF3FSKVConnector`、`NixlConnector` 等生态插件，并可用 **`MultiConnector`** 将“本地 CPU/NVMe 卸载”与“跨机 NIXL PD 传输”串联编排。
- **TensorRT-LLM 1.4（原生四级 `StorageManager` + Connector）**：
  - V2 原生内置四级存储编排 **`StorageManager`**（GPU HBM → Host DRAM → Disk → Remote Memory），包含 `CopyEngine`、冷页编解码 `ColdPageCodec` 及 GPUDirect Storage（`GDS`）；
  - 同时提供双端解耦的 `KvCacheConnector`（`KvCacheConnectorScheduler` / `KvCacheConnectorWorker`），仓库自带 **NVIDIA Dynamo KVBM**、**LMCache** 与 **Mooncake Store** 现成接入配置。

## 怎样选择更可能命中的节点

在多副本集群里，如果入口网关仍采用无状态的 Round-Robin（轮询）负载均衡，一个 10 轮对话的 Agent 会被随机打到 8 台不同机器上——**每台机器本地都只有冷缓存，单机再强的 RadixCache 命中率也会瞬间暴跌到 10% 以下**。

三家引擎的集群级解决方案高度一致——**引擎吐出 KV 块变更事件 + 上层路由器维护全局前缀/会话视图**：

| 引擎 | KV 事件发布机制 | 缓存感知与会话亲和路由 | 工程边界与注意点 |
|---|---|---|---|
| **SGLang** | Worker 通过 `ZmqEventPublisher` 发布 `BlockStored` / `BlockRemoved` / `AllBlocksCleared` | 内置 Rust 路由器 **`sgl-router`** + **`sgl-kv-indexer`**（gRPC 内存全局树）：`CacheAwarePolicy` 在高命中 Worker A 与 Power-of-Two 低负载 Worker B 间按 `load_factor`/`load_gap` 权衡（计算负载时自动扣除 A 已缓存前缀）；另支持 `SessionAwarePolicy` | `sgl-kv-indexer` 当前为单点内存软状态，重启后需重新预热，不提供 HA 复制 |
| **TensorRT-LLM 1.4** | C++ `KVCacheEventManager`（V1）或 `EventManager`（V2）通过 `/kv_cache_events` 暴露事件（含 `cacheLevel`、`priority`、`cacheSalt`） | 内置 **`KvCacheAwareRouter`**（自动兼容 V1 与 V2 SHA-256 哈希）与面向多轮 Agent 的 **`ConversationRouter`**（基于 `conversation_id` LRU + 内容步进 `blake3` 哈希，且原生支持子 Agent 亲和 **`subagent_affinity_id`**） | 支持配合 `SeatPool` 全局并发席位背压，避免热门前缀把单节点打穿 |
| **vLLM V1** | `KVCacheManager.take_events()` 汇总全节点块创建与驱逐事件供外部订阅 | 引擎核心保持克制，专注单节点与 DP 内 `DPCoordinator` / `DPLBAsyncMPClient` 负载均衡；跨节点前缀亲和交由外置路由层（如 vLLM Router / Gateway）消费 KV Events 实现 | 解耦灵活，易融入已有 K8s / Envoy AI 网关体系，但需额外部署维护路由控制面 |

> [!WARNING] 多副本集群的“热点雪崩”陷阱
> **缓存命中率并非越高越好**。如果 200 个共享同一份超长系统提示词的并发 Agent 全被死板地路由到同一台已有缓存的 Worker，该节点队列会瞬间爆炸，TTFT 反而不如打到空闲节点重算。因此生产路由必须像 `sgl-router` 的 `balanced` 模式那样，在**“省下的 Prefill Token 数”与“目标节点当前排队负载”**之间做动态权衡。
