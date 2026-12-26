```mermaid
flowchart TD
    A["训练完成一次更新"] --> B["组织需要传输的权重"] --> C["同步到推理节点"] --> D["用新版本继续采样"]
```

## 权重传输方式与成本

当模型规模迈向数百 B（如 671B MoE），且采用跨机训推分离时，每步全量传权重很快会撞上跨机网络墙。2026 年权重热同步已演进出四条技术路线：

1. **同卡 CUDA IPC（`verl` `naive` / `slime` `UpdateWeightFromTensor`）**：同机共置首选，零网络拷贝；
2. **双缓冲分桶 NCCL 广播（`verl` `NCCLCheckpointEngine` / `slime` `UpdateWeightFromDistributed`）**：
   - `verl` 采用 `send_buf`/`recv_buf` 双缓冲桶并支持 `multi_sender=True`（借同机 NVLink 邻卡作多 NIC 扇出中继）；
   - `slime` 为每个 Pipeline Parallel 阶段建独立 NCCL 组（`"slime-pp_{pp_rank}"`），把非专家 TP 参数与 MoE 专家 EP 参数分两段分桶广播，并支持 `compressed-tensors` INT4/FP4 前后置量化；
3. **RDMA 单边读 / P2P 引擎（`verl` `NIXL` / `Mooncake` / `KIMI PS`）**：直接复用推理引擎 [PD 分离架构](#/inference-engines/scheduling-and-acceleration) 里同一套 NIXL / Mooncake 高速 RDMA 通道，避免维护跨整个训练+推理集群的脆弱超大 NCCL 通信组；
4. **稀疏字节差分热同步（2026 最亮眼突破：`verl` `delta_sharded` & `slime` `UpdateWeightFromDiskDelta`）**：
   - 单步 RL 梯度更新后，大量 BF16/FP8 参数在数值量化粒度上实际**并未变化**。两家框架都在首轮全量同步后于 pinned CPU 建立权重快照，后续每步只比对字节差异，仅传输 `(int32 idx, val)` 稀疏补丁；
   - `verl` 通过 SGLang 官方 `--custom-weight-loader` 钩子原地 masked-apply，Rollout 端峰值额外显存仅 1 个 bucket；`slime` 更支持将压缩 Delta 写入共享存储，各机通过文件锁串行打补丁后重载，彻底摆脱跨集群通信组故障牵连。
