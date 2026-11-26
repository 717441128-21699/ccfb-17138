import { useEffect, useRef } from 'react';
import { DEFECT_COLORS, DEFECT_LABELS } from '../config/presets';
import { qcStore, useQc } from '../state/store';
import type { BoxMm } from '../types';
import { clamp } from '../lib/rng';

interface ViewState {
  scale: number;
  cxPx: number;
  cyPx: number;
}

export function LongImageCanvas({ height = 'calc(100vh - 210px)' }: { height?: string }) {
  const snap = useQc();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<ViewState>({ scale: 0.5, cxPx: 0, cyPx: 0 });
  const dragRef = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const metaRef = useRef(snap.meta);
  metaRef.current = snap.meta;

  const draw = () => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = wrap.clientWidth;
    const cssH = wrap.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a0e13';
    ctx.fillRect(0, 0, cssW, cssH);

    const meta = metaRef.current;
    const img = imageRef.current;
    const view = viewRef.current;
    if (!meta || !img) {
      ctx.fillStyle = '#7d8b9c';
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('等待线扫相机数据…', cssW / 2, cssH / 2);
      return;
    }

    const sourceW = cssW / view.scale;
    const sourceH = cssH / view.scale;
    const maxSx = Math.max(0, img.width - sourceW);
    const maxSy = Math.max(0, img.height - sourceH);
    if (sourceW <= img.width) view.cxPx = clamp(view.cxPx, sourceW / 2, img.width - sourceW / 2);
    if (sourceH <= img.height) view.cyPx = clamp(view.cyPx, sourceH / 2, img.height - sourceH / 2);
    const sx = clamp(view.cxPx - sourceW / 2, 0, maxSx);
    const sy = clamp(view.cyPx - sourceH / 2, 0, maxSy);

    ctx.imageSmoothingEnabled = view.scale < 2.5;
    ctx.drawImage(img, sx, sy, Math.min(sourceW, img.width), Math.min(sourceH, img.height), 0, 0, cssW, cssH);

    const ppm = meta.widthPx / meta.widthMm;
    const toX = (mm: number) => (mm * ppm - sx) * view.scale;
    const toY = (mm: number) => (mm * ppm - sy) * view.scale;

    const drawBox = (box: BoxMm, color: string, label?: string, dashed = false, width = 2) => {
      const x = toX(box.x);
      const y = toY(box.y);
      const w = box.w * ppm * view.scale;
      const h = box.h * ppm * view.scale;
      if (x + w < -20 || y + h < -20 || x > cssW + 20 || y > cssH + 20) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dashed ? [7 / Math.max(0.45, view.scale), 5 / Math.max(0.45, view.scale)] : []);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      if (label && w > 18 && h > 10) {
        ctx.font = '12px "Microsoft YaHei", system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        const ly = y > 20 ? y - 19 : y + 2;
        ctx.fillStyle = 'rgba(8, 12, 18, .82)';
        ctx.fillRect(x, ly, tw + 10, 18);
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + 5, ly + 9);
      }
      ctx.restore();
    };

    if (snap.showNodes && snap.report) {
      for (const n of snap.report.nodes) drawBox(n, '#f59e0b', '竹节', true, 1.4);
    }
    if (snap.showTruth && snap.meta) {
      for (const d of snap.meta.truth.defects) {
        drawBox(d, '#67e8f9', `真值·${DEFECT_LABELS[d.type]}`, true, 1.5);
      }
    }
    if (snap.showAnnotations && snap.report) {
      for (const e of snap.report.toleranceEvents) {
        drawBox(e, '#fb923c', e.kind === 'width' ? '宽度超差' : '缝宽超差', false, 2.2);
      }
      for (const d of snap.report.detections) {
        drawBox(d, DEFECT_COLORS[d.type], DEFECT_LABELS[d.type], false, 2);
      }
    }

    // 视口边框信息
    ctx.fillStyle = 'rgba(8, 12, 18, .72)';
    ctx.fillRect(10, cssH - 34, 230, 24);
    ctx.fillStyle = '#b9c6d6';
    ctx.font = '12px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`缩放 ${(view.scale * 100).toFixed(0)}%  X ${(sx / ppm).toFixed(1)}mm  Y ${(sy / ppm).toFixed(1)}mm`, 18, cssH - 22);
  };

  useEffect(() => {
    const unsub = qcStore.onChunk((chunk) => {
      let imageCanvas = imageRef.current;
      if (!imageCanvas || imageCanvas.width !== chunk.widthPx) {
        const meta = qcStore.snapshot.meta;
        if (!meta || meta.widthPx !== chunk.widthPx) return;
        imageCanvas = document.createElement('canvas');
        imageCanvas.width = meta.widthPx;
        imageCanvas.height = meta.heightPx;
        imageRef.current = imageCanvas;
      }
      const ctx = imageCanvas.getContext('2d');
      if (!ctx) return;
      const bytes = new Uint8ClampedArray(chunk.buffer);
      const imageData = new ImageData(bytes, chunk.widthPx, chunk.rows);
      ctx.putImageData(imageData, 0, chunk.yPx);
      requestAnimationFrame(draw);
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!snap.meta) return;
    if (
      !imageRef.current ||
      imageRef.current.width !== snap.meta.widthPx ||
      imageRef.current.height !== snap.meta.heightPx
    ) {
      const canvas = document.createElement('canvas');
      canvas.width = snap.meta.widthPx;
      canvas.height = snap.meta.heightPx;
      imageRef.current = canvas;
    }
    const wrap = wrapRef.current;
    const fit = wrap ? wrap.clientWidth / snap.meta.widthPx : 0.5;
    const scale = clamp(fit, 0.08, 1.4);
    viewRef.current = {
      scale,
      cxPx: snap.meta.widthPx / 2,
      cyPx: (wrap?.clientHeight ?? 600) / 2 / scale
    };
    requestAnimationFrame(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.meta?.widthPx, snap.meta?.heightPx]);

  useEffect(() => {
    requestAnimationFrame(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.report, snap.showAnnotations, snap.showTruth, snap.showNodes, snap.meta]);

  useEffect(() => {
    if (!snap.focus || !snap.meta) return;
    const ppm = snap.meta.widthPx / snap.meta.widthMm;
    viewRef.current.cxPx = snap.focus.xMm * ppm;
    viewRef.current.cyPx = snap.focus.yMm * ppm;
    if (snap.focus.scale) viewRef.current.scale = snap.focus.scale;
    else viewRef.current.scale = Math.max(viewRef.current.scale, 3.4);
    requestAnimationFrame(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.focus?.nonce]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ro = new ResizeObserver(() => requestAnimationFrame(draw));
    ro.observe(wrap);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const view = viewRef.current;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (e.ctrlKey || e.metaKey) {
        const ix = view.cxPx + (mx - rect.width / 2) / view.scale;
        const iy = view.cyPx + (my - rect.height / 2) / view.scale;
        const next = clamp(view.scale * Math.exp(-e.deltaY * 0.0016), 0.08, 9);
        view.cxPx = ix - (mx - rect.width / 2) / next;
        view.cyPx = iy - (my - rect.height / 2) / next;
        view.scale = next;
      } else {
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        const dx = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
        view.cyPx += dy / view.scale;
        view.cxPx += (e.shiftKey ? dy : dx) / view.scale;
      }
      requestAnimationFrame(draw);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const zoomBy = (factor: number) => {
    const view = viewRef.current;
    view.scale = clamp(view.scale * factor, 0.08, 9);
    requestAnimationFrame(draw);
  };

  const fitWidth = () => {
    const meta = metaRef.current;
    const wrap = wrapRef.current;
    if (!meta || !wrap) return;
    viewRef.current.scale = clamp(wrap.clientWidth / meta.widthPx, 0.08, 1.4);
    viewRef.current.cxPx = meta.widthPx / 2;
    viewRef.current.cyPx = wrap.clientHeight / 2 / viewRef.current.scale;
    requestAnimationFrame(draw);
  };

  return (
    <div className="canvas-shell" ref={wrapRef} style={{ height }}>
      <canvas
        ref={canvasRef}
        className="long-canvas"
        onPointerDown={(e) => {
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, cx: viewRef.current.cxPx, cy: viewRef.current.cyPx };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          const scale = viewRef.current.scale;
          viewRef.current.cxPx = d.cx - (e.clientX - d.x) / scale;
          viewRef.current.cyPx = d.cy - (e.clientY - d.y) / scale;
          requestAnimationFrame(draw);
        }}
        onPointerUp={() => (dragRef.current = null)}
        onPointerCancel={() => (dragRef.current = null)}
      />
      <div className="canvas-toolbar">
        <button type="button" onClick={() => zoomBy(1.25)}>＋</button>
        <button type="button" onClick={() => zoomBy(0.8)}>－</button>
        <button type="button" onClick={fitWidth}>适宽</button>
        <span>拖拽平移 · 滚轮纵移 · Ctrl+滚轮缩放</span>
      </div>
    </div>
  );
}
