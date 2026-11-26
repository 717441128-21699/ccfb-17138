import { useEffect } from 'react';
import { CameraSettingsPage } from './pages/CameraSettingsPage';
import { LivePage } from './pages/LivePage';
import { MeasurementPage } from './pages/MeasurementPage';
import { ReportPage } from './pages/ReportPage';
import { qcStore, useQc } from './state/store';
import type { PageKey } from './types';

const NAV: Array<{ key: PageKey; label: string; icon: string }> = [
  { key: 'camera', label: '相机设置', icon: '⚙' },
  { key: 'live', label: '实时长图', icon: '▦' },
  { key: 'measurement', label: '篾片测量', icon: '↔' },
  { key: 'report', label: '质检报告', icon: '▤' }
];

export default function App() {
  const snap = useQc();

  useEffect(() => {
    // 首屏自动合成并扫描默认示例卷，避免各页面为空。
    const timer = window.setTimeout(() => qcStore.start(), 250);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">竹</div>
          <div>
            <h1>竹席线扫视觉质检系统</h1>
            <p>Line-scan stitching · encoder correction · strip metrology · defect classification</p>
          </div>
        </div>
        <nav className="main-nav">
          {NAV.map((n) => (
            <button
              key={n.key}
              type="button"
              className={snap.page === n.key ? 'nav-btn active' : 'nav-btn'}
              onClick={() => qcStore.setPage(n.key)}
            >
              <span className="nav-icon">{n.icon}</span>
              {n.label}
            </button>
          ))}
        </nav>
        <div className={`worker-state state-${snap.status.state}`}>
          <i />
          <span>{snap.status.message ?? 'Worker 就绪'}</span>
        </div>
      </header>

      <main className="main-content">
        {snap.error && <div className="error-banner">Worker 错误：{snap.error}</div>}
        {snap.page === 'camera' && <CameraSettingsPage />}
        {snap.page === 'live' && <LivePage />}
        {snap.page === 'measurement' && <MeasurementPage />}
        {snap.page === 'report' && <ReportPage />}
      </main>
    </div>
  );
}
