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
  color = '#00d4ff',
  accentColor = '#6366f1',
  size = 118,
}: CyberRadarRingProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const strokeWidth = 8;
  const radius = (size - 22) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  const gradId = `da-ring-${label.replace(/[^a-zA-Z0-9]/g, '')}-${size}`;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px 10px',
        clipPath: 'polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)',
        background:
          'linear-gradient(#00f0ff, #00f0ff) top left / 12px 2px no-repeat,' +
          'linear-gradient(#00f0ff, #00f0ff) top left / 2px 12px no-repeat,' +
          'linear-gradient(#7c3aed, #7c3aed) bottom right / 12px 2px no-repeat,' +
          'linear-gradient(#7c3aed, #7c3aed) bottom right / 2px 12px no-repeat,' +
          'linear-gradient(155deg, rgba(10, 20, 42, 0.9) 0%, rgba(7, 13, 28, 0.94) 100%)',
        border: '1px solid rgba(56, 189, 248, 0.24)',
        boxShadow: '0 8px 24px -10px rgba(0, 240, 255, 0.24), inset 0 1px 0 rgba(125, 211, 252, 0.12)',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={color} />
            <stop offset="100%" stopColor={accentColor} />
          </linearGradient>
          <filter id={`${gradId}-glow`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <circle
          cx={cx}
          cy={cy}
          r={radius + 6}
          fill="none"
          stroke="rgba(56, 189, 248, 0.18)"
          strokeWidth="1"
          strokeDasharray="4 6"
        />
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="rgba(56, 189, 248, 0.12)"
          strokeWidth={strokeWidth}
        />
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
          filter={`url(#${gradId}-glow)`}
          style={{ transition: 'stroke-dashoffset 0.6s cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
        <text
          x={cx}
          y={cy - 2}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="#e6f1ff"
          fontSize={size >= 110 ? 18 : 15}
          fontWeight={800}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {valueText}
        </text>
        {subText && (
          <text
            x={cx}
            y={cy + 16}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#7dd3fc"
            fontSize={10}
            fontWeight={600}
          >
            {subText}
          </text>
        )}
      </svg>
      <div
        style={{
          marginTop: 6,
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: '0.06em',
          color: '#9bb2d4',
          textTransform: 'uppercase',
          textAlign: 'center',
        }}
      >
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

  return (
    <div
      style={{
        padding: '14px 16px',
        clipPath: 'polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)',
        background:
          'linear-gradient(#00f0ff, #00f0ff) top left / 14px 2px no-repeat,' +
          'linear-gradient(#00f0ff, #00f0ff) top left / 2px 14px no-repeat,' +
          'linear-gradient(#7c3aed, #7c3aed) bottom right / 14px 2px no-repeat,' +
          'linear-gradient(#7c3aed, #7c3aed) bottom right / 2px 14px no-repeat,' +
          'linear-gradient(155deg, rgba(10, 20, 42, 0.9) 0%, rgba(7, 13, 28, 0.94) 100%)',
        border: '1px solid rgba(56, 189, 248, 0.24)',
        boxShadow: '0 8px 24px -10px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(125, 211, 252, 0.1)',
        height: '100%',
      }}
    >
      <div className="da-hud-label" style={{ marginBottom: 12 }}>
        {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.map((item) => {
          const pct = Math.max(2, Math.min(100, (Math.abs(item.value) / maxVal) * 100));
          const barColor = item.color || '#00d4ff';
          return (
            <div key={item.label}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 12 }}>
                <span style={{ color: '#cbd5e1', fontWeight: 500 }}>{item.label}</span>
                <span style={{ color: barColor, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{item.display}</span>
              </div>
              <div
                style={{
                  height: 8,
                  borderRadius: 999,
                  background: 'rgba(56, 189, 248, 0.1)',
                  border: '1px solid rgba(56, 189, 248, 0.16)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${barColor}99 0%, ${barColor} 100%)`,
                    boxShadow: `0 0 12px ${barColor}88`,
                    transition: 'width 0.5s cubic-bezier(0.22, 1, 0.36, 1)',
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
        clipPath: 'polygon(12px 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%, 0 12px)',
        background:
          'linear-gradient(#00f0ff, #00f0ff) top left / 16px 2px no-repeat,' +
          'linear-gradient(#00f0ff, #00f0ff) top left / 2px 16px no-repeat,' +
          'linear-gradient(#7c3aed, #7c3aed) bottom right / 16px 2px no-repeat,' +
          'linear-gradient(#7c3aed, #7c3aed) bottom right / 2px 16px no-repeat,' +
          'linear-gradient(155deg, rgba(8, 17, 36, 0.94) 0%, rgba(5, 11, 24, 0.96) 100%)',
        border: '1px solid rgba(0, 240, 255, 0.28)',
        boxShadow: '0 10px 30px -12px rgba(0, 240, 255, 0.24), inset 0 1px 0 rgba(125, 211, 252, 0.14)',
        marginBottom: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div className="da-hud-label">{title}</div>
          {subtitle && <div style={{ fontSize: 11.5, color: '#8ba3c7', marginTop: 2 }}>{subtitle}</div>}
        </div>
        <div style={{ display: 'flex', gap: 14, fontSize: 11, color: '#9bb2d4' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 3, borderRadius: 2, background: '#00d4ff', boxShadow: '0 0 8px #00d4ff', display: 'inline-block' }} />
            分时倍率波形
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: 'rgba(99, 102, 241, 0.55)', display: 'inline-block' }} />
            历史订单热力柱
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 210, display: 'block' }}>
        <defs>
          <linearGradient id="daWaveLine" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="45%" stopColor="#00d4ff" />
            <stop offset="80%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#10f5a0" />
          </linearGradient>
          <linearGradient id="daWaveArea" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(0, 212, 255, 0.3)" />
            <stop offset="100%" stopColor="rgba(0, 212, 255, 0.0)" />
          </linearGradient>
          <filter id="daWaveGlow" x="-10%" y="-25%" width="120%" height="150%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Horizontal scan grid */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const val = maxM - (maxM - minM) * t;
          const y = padT + plotH * t;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="rgba(56, 189, 248, 0.1)" strokeWidth="1" />
              <text x={padL - 8} y={y + 3} textAnchor="end" fill="#6b87ae" fontSize="10" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {val.toFixed(2)}
              </text>
            </g>
          );
        })}

        {/* Baseline 1.00 */}
        {baselineY >= padT && baselineY <= padT + plotH && (
          <line
            x1={padL}
            y1={baselineY}
            x2={width - padR}
            y2={baselineY}
            stroke="rgba(16, 245, 160, 0.45)"
            strokeWidth="1"
            strokeDasharray="5 5"
          />
        )}

        {/* Order telemetry bars */}
        {points.map((p, i) => {
          const ord = p.orders || 0;
          if (ord <= 0) return null;
          const barH = (ord / maxOrd) * (plotH * 0.48);
          const bx = xOf(i) - 6;
          const by = padT + plotH - barH;
          return (
            <rect
              key={`bar-${p.hour}`}
              x={bx}
              y={by}
              width={12}
              height={barH}
              rx={3}
              fill="rgba(99, 102, 241, 0.34)"
              stroke="rgba(129, 140, 248, 0.45)"
              strokeWidth="0.6"
            />
          );
        })}

        {/* Area & Glowing Line */}
        <path d={areaPath} fill="url(#daWaveArea)" />
        <path d={linePath} fill="none" stroke="url(#daWaveLine)" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" filter="url(#daWaveGlow)" />

        {/* Data nodes & labels */}
        {points.map((p, i) => {
          const cx = xOf(i);
          const cy = yOf(p.mult);
          const nodeColor = p.color || '#00d4ff';
          return (
            <g key={`pt-${p.hour}`}>
              <title>{`${String(p.hour).padStart(2, '0')}:00 · 倍率 ${p.mult.toFixed(2)} · 订单 ${p.orders ?? 0} · ROAS ${(p.roas ?? 0).toFixed(2)}`}</title>
              <circle cx={cx} cy={cy} r={3.6} fill="#050914" stroke={nodeColor} strokeWidth="2" />
              {i % 2 === 0 && (
                <text x={cx} y={cy - 9} textAnchor="middle" fill="#b8eaff" fontSize="9.5" fontWeight={700} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {p.mult.toFixed(2)}
                </text>
              )}
              <text x={cx} y={height - 10} textAnchor="middle" fill="#6b87ae" fontSize="10" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {String(p.hour).padStart(2, '0')}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
