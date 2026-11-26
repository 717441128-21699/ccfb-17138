import { useEffect, useState } from 'react';
import { SPECIES, STRIP_SPECS } from '../config/presets';
import { qcStore, useQc } from '../state/store';
import type { BenchmarkResult, CameraSettings } from '../types';
import { BenchmarkSummary } from '../components/BenchmarkSummary';
import { Badge, Card, Stat } from '../components/ui';

function NumberField({ label, value, step = 1, min, max, unit, onChange }: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="input-unit">
        <input
          type="number"
          value={Number.isFinite(value) ? value : 0}
          step={step}
          min={min}
          max={max}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        {unit && <em>{unit}</em>}
      </div>
    </label>
  );
}

export function CameraSettingsPage() {
  const snap = useQc();
  const s = snap.settings;
  const [saved, setSaved] = useState(false);
  const [staticBenchmark, setStaticBenchmark] = useState<BenchmarkResult | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}benchmark-result.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setStaticBenchmark(j as BenchmarkResult))
      .catch(() => undefined);
  }, []);

  const update = <K extends keyof CameraSettings>(key: K, value: CameraSettings[K]) => {
    qcStore.updateSetting(key, value);
    setSaved(false);
  };

  const benchmark = snap.benchmark ?? staticBenchmark;

  return (
    <div className="page-grid camera-page">
      <div className="stack">
        <Card title="相机与编码器设置" extra={<Badge tone={snap.status.state === 'running' ? 'accent' : 'default'}>{snap.status.message ?? '就绪'}</Badge>}>
          <div className="form-grid">
            <label className="field field-wide">
              <span>竹种 / 外观模型</span>
              <select value={s.speciesId} onChange={(e) => update('speciesId', e.target.value)}>
                {SPECIES.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}（{sp.latin}）</option>)}
              </select>
            </label>
            <label className="field field-wide">
              <span>篾片规格</span>
              <select value={s.specId} onChange={(e) => update('specId', e.target.value)}>
                {STRIP_SPECS.map((sp) => <option key={sp.id} value={sp.id}>{sp.name} · {sp.stripCount} 根</option>)}
              </select>
            </label>

            <NumberField label="随机种子" value={s.seed} step={1} onChange={(v) => update('seed', Math.round(v))} />
            <NumberField label="卷长" value={s.rollLengthMm} min={120} max={2000} step={20} unit="mm" onChange={(v) => update('rollLengthMm', v)} />
            <NumberField label="横向分辨率" value={s.pxPerMm} min={5} max={20} step={1} unit="px/mm" onChange={(v) => update('pxPerMm', v)} />
            <NumberField label="线扫行频" value={s.lineRateHz} min={300} max={4000} step={50} unit="Hz" onChange={(v) => update('lineRateHz', v)} />
            <NumberField label="走带速度" value={s.speedMPerMin} min={1} max={30} step={0.5} unit="m/min" onChange={(v) => update('speedMPerMin', v)} />
            <NumberField label="速度波动" value={s.speedVariation} min={0} max={0.6} step={0.02} onChange={(v) => update('speedVariation', v)} />
            <NumberField label="编码器脉冲当量" value={s.encoderPulseMm} min={0.005} max={0.2} step={0.01} unit="mm" onChange={(v) => update('encoderPulseMm', v)} />
            <NumberField label="宽度公差" value={s.widthToleranceMm} min={0.05} max={2} step={0.02} unit="mm" onChange={(v) => update('widthToleranceMm', v)} />
            <NumberField label="缝宽公差" value={s.gapToleranceMm} min={0.05} max={2} step={0.02} unit="mm" onChange={(v) => update('gapToleranceMm', v)} />
            <NumberField label="瑕疵密度" value={s.defectDensity} min={0.25} max={2} step={0.1} onChange={(v) => update('defectDensity', v)} />
            <NumberField label="传感器噪声" value={s.noiseLevel} min={0} max={20} step={1} onChange={(v) => update('noiseLevel', v)} />
          </div>

          <label className="toggle-row big">
            <input type="checkbox" checked={s.encoderCorrection} onChange={(e) => update('encoderCorrection', e.target.checked)} />
            <span><b>启用编码器纵向校正</b><small>速度快慢变化时，按累计编码器位置重采样到等物理间距长图</small></span>
          </label>

          <div className="button-row">
            <button type="button" className="btn primary" onClick={() => { qcStore.start(); setSaved(true); }}>
              开始合成并扫描一卷
            </button>
            <button type="button" className="btn" onClick={() => qcStore.runBenchmark()}>运行精度自检</button>
            <button type="button" className="btn ghost" onClick={() => qcStore.setPage('live')}>前往实时长图</button>
            {saved && <span className="inline-ok">设置已应用到新任务</span>}
          </div>
        </Card>
      </div>

      <div className="stack">
        <Card title="产线节拍预算">
          <div className="stat-grid two">
            <Stat label="目标速度" value="6.0" unit="m/min" hint="= 100 mm/s" />
            <Stat label="纵向采样" value="10" unit="行/mm" hint="6 m/min 时约 1000 行/s" />
            <Stat label="当前行频" value={s.lineRateHz} unit="Hz" tone="accent" />
            <Stat label="编码器当量" value={s.encoderPulseMm} unit="mm/pulse" />
          </div>
          <p className="form-hint">
            Worker 中完成编码器拼接、篾片边缘测量和连通域瑕疵识别；主线程只负责 Canvas 绘制与交互，避免大图计算阻塞页面。
          </p>
        </Card>

        {snap.benchmark ? <BenchmarkSummary result={snap.benchmark} compact /> : benchmark ? <BenchmarkSummary result={benchmark} compact /> : (
          <Card title="验收指标">
            <ul className="requirement-list">
              <li>篾片宽度、缝宽测量误差 ≤ <b>0.1 mm</b></li>
              <li>虫眼、霉点、裂缝、竹青残留漏检率 ≤ <b>3%</b></li>
              <li>竹节误报为瑕疵比例 ≤ <b>1%</b></li>
              <li>6 m/min 走带时 Worker 处理速度保留安全余量，不积压</li>
              <li>长图 Canvas 虚拟视口渲染，可拖拽、缩放和点击定位</li>
            </ul>
            <p className="form-hint">点击“运行精度自检”会在 Web Worker 中合成 24 卷带真值扫描图并输出最新指标。</p>
          </Card>
        )}
      </div>
    </div>
  );
}
