import React from 'react';

export interface CyberRadarRingProps {
  label: string;
  valueText: string;
  subText?: string;
  percent: number; // 0..100
  color?: string;
  accentColor?: string;
  size?: number;
}

export function CyberRadarRing({
  label,
  valueText,
  subText,
  percent,
  color = '#2563eb',
  accentColor = '#3b82f6',
  size = 114,
}: CyberRadarRingProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const strokeWidth = 9;
  const radius = (size - 20) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  const gradId = `bw-ring-${label.replace(/[^a-zA-Z0-9]/g, '')}-${size}`;
  const safeColor = color === '#00d4ff' || color === '#00f0ff' ? '#2563eb' : color === '#10f5a0' ? '#10b981' : color === '#ff4d6d' ? '#ef4444' : color === '#ffb020' ? '#f59e0b' : color;
  const safeAccent = accentColor === '#00d4ff' || accentColor === '#00f0ff' ? '#3b82f6' : accentColor === '#6366f1' ? '#6366f1' : accentColor === '#ff4d6d' ? '#f97316' : accentColor;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px 10px',
        borderRadius: 12,
        background: '#ffffff',
        border: '1px solid #dbeafe',
        boxShadow: '0 2px 8px rgba(37, 99, 235, 0.06)',
        height: '100%',
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block' }}>
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={safeColor} />
            <stop offset="100%" stopColor={safeAccent} />
          </linearGradient>
        </defs>
        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#eff6ff" strokeWidth={strokeWidth} />
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${cx} ${cy})`}
          style={{ transition: 'stroke-dashoffset 0.5s ease' }}
        />
        <text
          x={cx}
          y={cy - 3}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="#0f172a"
          fontSize={18}
          fontWeight={700}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {valueText}
        </text>
        {subText && (
          <text
            x={cx}
            y={cy + 15}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#64748b"
            fontSize={10}
            fontWeight={500}
          >
            {subText}
          </text>
        )}
      </svg>
      <div style={{ marginTop: 6, fontSize: 12, fontWeight: 600, color: '#1e3a8a', textAlign: 'center' }}>
        {label}
      </div>
    </div>
  );
}

export interface CyberBarItem {
  label: string;
  value: number;
  display: string;
  color?: string;
}

export function CyberBarChart({
  title,
  items,
  maxOverride,
}: {
  title: string;
  items: CyberBarItem[];
  maxOverride?: number;
}) {
  const maxVal = maxOverride ?? Math.max(1, ...items.map((i) => Math.abs(i.value)));
  const normalizeColor = (c?: string) => {
    if (!c || c === '#00d4ff' || c === '#00f0ff') return '#2563eb';
    if (c === '#10f5a0') return '#10b981';
    if (c === '#ff4d6d') return '#ef4444';
    if (c === '#ffb020') return '#f59e0b';
    if (c === '#818cf8') return '#6366f1';
    return c;
  };

  return (
    <div
      style={{
        padding: '14px 16px',
        borderRadius: 12,
        background: '#ffffff',
        border: '1px solid #dbeafe',
        boxShadow: '0 2px 8px rgba(37, 99, 235, 0.06)',
        height: '100%',
      }}
    >
      <div style={{ fontSize: 12.5, fontWeight: 700, color: '#1e3a8a', marginBottom: 12 }}>
        {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
        {items.map((item) => {
          const pct = Math.max(2, Math.min(100, (Math.abs(item.value) / maxVal) * 100));
          const barColor = normalizeColor(item.color);
          return (
            <div key={item.label}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 12 }}>
                <span style={{ color: '#334155', fontWeight: 500 }}>{item.label}</span>
                <span style={{ color: barColor, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{item.display}</span>
              </div>
              <div style={{ height: 8, borderRadius: 999, background: '#eff6ff', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: barColor,
                    transition: 'width 0.45s ease',
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface CyberWavePoint {
  hour: number;
  mult: number;
  orders?: number;
  roas?: number;
  color?: string;
}

export function CyberHourlyWave({
  title,
  subtitle,
  points,
}: {
  title: string;
  subtitle?: string;
  points: CyberWavePoint[];
}) {
  const width = 920;
  const height = 210;
  const padL = 44;
  const padR = 20;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const mults = points.map((p) => p.mult);
  const minM = Math.max(0, Math.floor((Math.min(...mults, 0.6) - 0.1) * 10) / 10);
  const maxM = Math.ceil((Math.max(...mults, 1.2) + 0.12) * 10) / 10;
  const maxOrd = Math.max(1, ...points.map((p) => p.orders || 0));

  const xOf = (idx: number) => padL + (points.length <= 1 ? 0 : (idx / (points.length - 1)) * plotW);
  const yOf = (m: number) => padT + ((maxM - m) / Math.max(0.01, maxM - minM)) * plotH;

  const lineCoords = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.mult).toFixed(1)}`);
  const linePath = `M ${lineCoords.join(' L ')}`;
  const areaPath = `${linePath} L ${xOf(points.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L ${xOf(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const baselineY = yOf(1.0);

  return (
    <div
      style={{
        padding: '14px 16px 10px',
        borderRadius: 12,
        background: '#ffffff',
        border: '1px solid #dbeafe',
        boxShadow: '0 2px 8px rgba(37, 99, 235, 0.06)',
        marginBottom: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1e3a8a' }}>{title}</div>
          {subtitle && <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>{subtitle}</div>}
        </div>
        <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: '#475569' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 3, borderRadius: 2, background: '#2563eb', display: 'inline-block' }} />
            分时倍率曲线
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: '#bfdbfe', display: 'inline-block' }} />
            历史订单分布
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 210, display: 'block' }}>
        <defs>
          <linearGradient id="bwWaveArea" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(37, 99, 235, 0.22)" />
            <stop offset="100%" stopColor="rgba(37, 99, 235, 0.01)" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const val = maxM - (maxM - minM) * t;
          const y = padT + plotH * t;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              <text x={padL - 8} y={y + 3} textAnchor="end" fill="#64748b" fontSize="10" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {val.toFixed(2)}
              </text>
            </g>
          );
        })}

        {baselineY >= padT && baselineY <= padT + plotH && (
          <line x1={padL} y1={baselineY} x2={width - padR} y2={baselineY} stroke="#10b981" strokeWidth="1" strokeDasharray="5 5" />
        )}

        {points.map((p, i) => {
          const ord = p.orders || 0;
          if (ord <= 0) return null;
          const barH = (ord / maxOrd) * (plotH * 0.48);
          return (
            <rect
              key={`bar-${p.hour}`}
              x={xOf(i) - 6}
              y={padT + plotH - barH}
              width={12}
              height={barH}
              rx={3}
              fill="#bfdbfe"
            />
          );
        })}

        <path d={areaPath} fill="url(#bwWaveArea)" />
        <path d={linePath} fill="none" stroke="#2563eb" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />

        {points.map((p, i) => {
          const cx = xOf(i);
          const cy = yOf(p.mult);
          return (
            <g key={`pt-${p.hour}`}>
              <title>{`${String(p.hour).padStart(2, '0')}:00 · 倍率 ${p.mult.toFixed(2)} · 订单 ${p.orders ?? 0} · ROAS ${(p.roas ?? 0).toFixed(2)}`}</title>
              <circle cx={cx} cy={cy} r={3.5} fill="#ffffff" stroke="#2563eb" strokeWidth="2" />
              {i % 2 === 0 && (
                <text x={cx} y={cy - 9} textAnchor="middle" fill="#1e3a8a" fontSize="9.5" fontWeight={700} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {p.mult.toFixed(2)}
                </text>
              )}
              <text x={cx} y={height - 10} textAnchor="middle" fill="#64748b" fontSize="10" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {String(p.hour).padStart(2, '0')}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
