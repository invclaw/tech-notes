采样节点用第 12 版模型完成一批任务。训练节点据此更新到第 13 版。下一批请求从什么时候开始使用新权重，取决于两端怎样共享设备、传送参数和确认版本。

![RL 训推混合集群：Colocated 同卡共置 vs Disaggregated 训推分离与权重热同步引擎对比](./assets/rl-hybrid-weight-sync.svg)

## 哪些模块需要一起调度

早期 RL 框架往往把训练引擎和推理引擎硬揉在同一个脚本里写死权重切分转换（比如早期 `verl` 的 `FSDPSGLangShardingManager`、`MegatronVLLMShardingManager`），每换一个训练后端或推理引擎就要重写整套胶水代码。

2026 年源码核验显示，这一层已彻底完成解耦演进：
- **`verl` (`9bdd3713`)**：已完全退役旧版 `RayPPOTrainer` 与 `sharding_manager/` 目录，拆成正交三层——**统一训练后端 `BaseEngine`**（屏蔽 FSDP2 / Megatron / VeOmni / TorchTitan 差异，统一吐出逐张量/分片/增量参数）+ **独立热同步层 `verl/checkpoint_engine/`** + **三模式调度器 `PPOTrainerSync` / `PPOTrainerColocateAsync` / `PPOTrainerSeparateAsync`**；
- **`slime` (`79aa41a8`)**：选择**垂直深耕 Megatron-LM + SGLang** 组合，把两者的并行拓扑转换（PP/EP 广播 → TP All-Gather → HF 权重格式转换）与 SGLang 内存占用接口（`release_memory_occupation` / `resume_memory_occupation`）打磨到极致。

## 训练和推理共用 GPU 还是分开放置

把训练和推理摆在 GPU 集群上，本质是**时分复用（同卡共置）**与**空间隔离（训推分离）**的架构取舍：

| 对比维度 | Colocated（同卡共置） | Disaggregated（训推分离） |
|---|---|---|
| **代表实现** | `verl` `PPOTrainerSync` / `PPOTrainerColocateAsync`；`slime --colocate` | `verl` `PPOTrainerSeparateAsync`（独立 Rollout 池）；`slime` 独立 `actor_pg` + `rollout_pg` |
| **GPU 资源利用** | 全部 GPU 先一起采样、再一起训练，**零配比失衡**；但存在显式 CPU offload/onload、休眠唤醒与 KV Cache 清空重建开销 | 采样池与训练池**流水线完全重叠**，消除等待慢样本的 GPU 气泡；但需调优训推卡比例（`verl` 引入 **`HybridEngineMode`**，训练池等样本空闲时动态切为 Rollout 副本） |
| **权重热同步方式** | 同节点 **CUDA IPC** 零网络带宽开销，耗时仅取决于参数聚合与本地显存搬运 | 跨节点走 **NCCL 分桶广播 / NIXL / Mooncake RDMA / 稀疏 Delta**；支持解耦 **Publish/Commit**（训练发完快照立刻继续算下一步，后台异步刷推理池） |
| **长周期沙箱与容错** | 同步共置每步必须中止并休眠推理引擎，不适合动辄跑几分钟的 Coding Agent 沙箱 | **天然适配长程 Agent**：训练侧崩溃重启或扩缩容时，推理池（含 SGLang/vLLM PD 分离实例）与在途沙箱轨迹全程不断 |
| **策略陈旧度** | 同步模式天然 **100% On-Policy（staleness = 0）** | 异步流水线必然引入 Off-Policy 陈旧度，必须配套陈旧度上界控制与 [TIS/OPSM/R3 校正](#/agent-post-training/rl-algorithms-and-stability) |

## 共用时如何错开显存峰值

同卡共置最大的工程坑，是**训练侧权重还没退回 CPU，推理侧就同时把权重槽和几十 GB KV Cache 全唤醒回来，瞬间 OOM 炸机**。源码核验显示，`verl`（`ActorRolloutRefWorker.update_weights`）与 `slime`（`train.py`）不约而同收敛到完全一致的**两阶段唤醒协议**（这也直接解释了我们在 [vLLM V1 / TRT-LLM 源码](#/inference-engines/three-engines-architecture) 中看到的 `Sleep/WakeUp` 与 `/release_memory` 控制面接口的真正用途）：

```mermaid
sequenceDiagram
    participant Train as 训练引擎 (FSDP2 / Megatron)
    participant GPU as 同卡 GPU 显存 (HBM)
    participant Rollout as 推理引擎 (SGLang / vLLM)

    Note over Train,Rollout: 训练刚结束：Actor 占满显存，Rollout 处于 Sleep 休眠态
    Train->>Rollout: 1. resume(tags=["weights"]) 仅唤醒推理权重显存槽
    Train->>Rollout: 2. 流式逐桶 CUDA IPC 原地覆写新权重（支持在线 FP8/FP4 量化）
    Train->>GPU: 3. actor.to("cpu") + empty_cache() + distributed.barrier()
    Note over GPU: 确保全部 rank 训练态彻底退场，腾出大块连续显存
    Train->>Rollout: 4. resume(tags=["kv_cache"]) 唤醒 KV Cache 分页池
    Rollout->>Rollout: 5. 开启下一轮高并发 Rollout（结束时 release_memory_occupation 休眠）
```

> [!WARNING] 一个极其隐蔽的 CUDA IPC 并发 Bug（来自 `slime` 源码注释）
> 在同卡通过 `FlattenedTensorBucket` 给 SGLang 发 CUDA IPC 句柄时，`slime` **刻意每次都分配全新 Tensor 而不是复用发送缓冲区**——因为 SGLang 收到句柄后在自己的 CUDA Stream 上异步拷贝，如果发送端不等拷贝完成就复用原缓冲区写入下一桶参数，会悄无声息地把模型权重写花，导致训练指标莫名崩塌。
