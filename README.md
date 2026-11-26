# 竹席线扫视觉质检系统

TypeScript + React + Vite + Web Worker + Canvas 实现的竹席/竹帘线扫质检原型。系统会按多种竹种和篾片规格合成带真值的扫描长图，模拟变速走带与编码器读数，在 Worker 中完成等物理间距拼接、篾片边缘测量、竹节抑制和四类瑕疵识别，并提供相机设置、实时长图、篾片测量、质检报告四个页面。

## 快速开始

```bash
npm install
npm run dev
```

浏览器打开终端输出的 `http://127.0.0.1:5173/`。

生产构建：

```bash
npm run build
npm run preview
```

运行合成真值精度矩阵（4 竹种 × 3 规格 × 2 种子，共 24 卷）：

```bash
npm run benchmark
```

结果会打印到终端并写入 `benchmark-result.json`，同时复制到 `public/benchmark-result.json` 供相机设置页展示。

可选的无头浏览器冒烟检查（使用本机 Edge，不会额外下载浏览器）：

```bash
npm run build
npm run preview -- --port 4178
# 另一个终端：
npm run check:browser
```

## 已实现功能

- **合成扫描源与真值**
  - 毛竹、青皮竹、慈竹、斑竹四种颜色/纹理/节间距模型。
  - 细篾 `5.0×0.8 mm`、标准篾 `8.0×1.4 mm`、宽篾 `14.0×2.2 mm` 三种规格。
  - 逐根篾片宽度偏置、边缘波浪、局部超差鼓包、相邻缝宽变化。
  - 虫眼、霉点/霉斑、纵向裂缝、竹青残留四类程序化妆疵，并输出毫米级真值框。
  - 竹节位置和框真值；竹节使用横向连续暗带、暖色纤维特征识别并屏蔽。
- **编码器校正拼接**
  - 以固定行频产生时间采样行，速度包含慢正弦和伪随机波动。
  - 累计走带位置按编码器脉冲当量量化。
  - Worker 中按 `encoderMm × pxPerMm` 重采样到等物理间距长图；关闭校正时可对比固定行号拼接的速度拉伸/压缩。
- **篾片测量**
  - 每个纵向测量带计算列亮度剖面，自适应低/高分位阈值。
  - 亮区间检测篾片，阈值交叉线性插值得到亚像素左右缘。
  - 每 5 mm 一个样本，输出篾宽、缝宽、均值、标准差、极值和超差事件。
  - 超差连续样本合并为长图上的可点击位置框。
- **瑕疵识别**
  - ROI 限定在每根篾片内部，排除深色机台/缝隙。
  - 强暗掩码 + 8 邻域连通域识别虫眼和裂缝。
  - 软暗掩码、冷青/紫灰色掩码和邻近聚类识别霉斑。
  - 绿色色度阈值 + 连通域识别竹青残留。
  - 竹节横向暗带检测先于瑕疵识别执行，节点区域从暗瑕疵候选中屏蔽。
- **Web Worker**
  - 长图拼接、测量、瑕疵检测和精度矩阵均在 `src/workers/qc.worker.ts` 调用纯 TS 处理模块完成。
  - 拼接块使用 `Transferable` `ArrayBuffer` 移交主线程。
  - UI 状态、进度、批次耗时、有效行频和积压毫秒数实时显示。
- **Canvas 长图查看器**
  - Worker 推来的块先放入离屏 Canvas，可见区域再绘制到视口 Canvas。
  - 支持拖拽、滚轮纵移、Shift+滚轮横移、Ctrl/Cmd+滚轮缩放、按钮缩放和适宽。
  - 瑕疵、超差、竹节、合成真值分层绘制，可切换。
  - 报告/测量表点击“定位”后跨页面居中并放大到目标毫米坐标。
- **测量页与报告页**
  - 宽度/缝宽直方图、单根篾片沿长度曲线、公差带。
  - 每根篾片的均值、标准差、缝宽和合成真值误差。
  - 报告包含瑕疵分类、位置明细表、超差表、真值漏检/竹节误报统计。
  - 支持导出 JSON 和浏览器打印/PDF。

## 最新合成真值自检结果

最近一次 `npm run benchmark`：

| 指标 | 结果 | 验收线 |
|---|---:|---:|
| 篾宽最大绝对误差 | **0.090 mm** | ≤ 0.1 mm |
| 缝宽最大绝对误差 | **0.087 mm** | ≤ 0.1 mm |
| 虫眼漏检率 | **1.67%（2/120）** | ≤ 3% |
| 霉点/霉斑漏检率 | **0.00%（0/120）** | ≤ 3% |
| 裂缝漏检率 | **0.00%（0/120）** | ≤ 3% |
| 竹青残留漏检率 | **0.00%（0/120）** | ≤ 3% |
| 竹节误报率 | **0.00%（0/1626）** | ≤ 1% |
| 处理速度 | 约 75 ms/MP | 6 m/min 实时预算内 |

6 m/min 等于 100 mm/s；在 10 px/mm 下纵向约需 1000 行/s。标准规格单卷宽约 1482 px，实时带宽约 1.5 MP/s。基准中的离线分析吞吐余量显著高于该带宽，且 Worker 按 100 ms 批次显示积压值。

> 以上指标来自项目自带的程序化合成图和真值匹配，不等同于真实车间相机、镜头、光照和竹材分布下的现场验收。接入真实线扫相机时，应保留同一套 Worker 消息协议，将 `generateScan/sampleScanLine` 替换为相机 SDK/采集卡帧源，并用现场标注卷重新校准颜色、阈值和最小瑕疵尺寸。

## 代码结构

```text
src/
  config/presets.ts          # 竹种、篾片规格、默认相机/公差参数
  types.ts                   # 设置、真值、测量、检测、报告、Worker 协议
  lib/
    rng.ts                   # 确定性随机数、噪声和数值工具
    syntheticScan.ts         # 合成竹席扫描图、瑕疵/竹节真值、线采样
    stitcher.ts              # 编码器校正拼接器和变速行模拟
    measurement.ts           # 亚像素边缘、篾宽/缝宽、直方图、超差事件
    defects.ts               # 竹节抑制、连通域、四类瑕疵分类
    vision.ts                # 连通域、形态学膨胀、IoU 等视觉工具
    evaluation.ts            # 真值匹配、漏检/误报/竹节误报统计
    pipeline.ts              # 测量 + 检测 + 报告组装
    benchmark.ts             # 多竹种/规格/种子精度矩阵
  workers/qc.worker.ts       # 扫描模拟、拼接块推送、分析和基准任务
  state/store.tsx            # Worker 客户端与 useSyncExternalStore 状态
  components/
    LongImageCanvas.tsx      # 虚拟视口 Canvas、缩放拖拽、标注层
    BenchmarkSummary.tsx
    ui.tsx
  pages/
    CameraSettingsPage.tsx
    LivePage.tsx
    MeasurementPage.tsx
    ReportPage.tsx
scripts/
  benchmark.ts               # npm run benchmark
  browser-check.mjs          # 可选 Playwright/Edge 冒烟与截图
```

## 接入真实相机时的替换点

1. 将相机 SDK 每一行/每一编码块转换为 `LinePacket`：
   `{ seq, widthPx, rgba, encoderMm, nominalMm, capturedAt }`。
2. 继续使用 `EncoderStitcher.push(packet, true)`，无需改动 Canvas 和报告协议。
3. 用现场标定确认 `pxPerMm`、镜头畸变、横向视野和零位。
4. 用真实标注数据复核 `defects.ts` 中的色度、面积、长宽比和阈值。
5. 若卷长显著增大，可把离屏整卷 Canvas 换成分块金字塔；当前虚拟视口已经只绘制可见区域，但离屏位图仍按整卷 RGBA/Canvas 保留。
