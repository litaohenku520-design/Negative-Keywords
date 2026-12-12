# -*- coding: utf-8 -*-
"""Inject unified NeonBlade x shadcn-admin Sci-Fi Cyber-HUD theme into /sub/* iframe HTML."""
from __future__ import annotations

_SCIFI_SNIPPET = r"""
<style id="da-scifi-iframe-theme">
  :root {
    --da-bg: #050914;
    --da-surface: rgba(10, 18, 34, 0.9);
    --da-surface-2: rgba(15, 28, 52, 0.85);
    --da-border: rgba(56, 189, 248, 0.22);
    --da-cyan: #00f0ff;
    --da-violet: #7c3aed;
    --da-text: #e6f1ff;
    --da-muted: #94a3b8;
    --bg: #050914 !important;
    --bg-main: #050914 !important;
    --bg-card: rgba(10, 18, 34, 0.9) !important;
    --bg-panel: rgba(10, 18, 34, 0.9) !important;
    --surface: rgba(10, 18, 34, 0.9) !important;
    --card-bg: rgba(10, 18, 34, 0.9) !important;
    --border-color: rgba(56, 189, 248, 0.22) !important;
    --text-primary: #e6f1ff !important;
    --text-secondary: #94a3b8 !important;
    color-scheme: dark;
  }
  html, body {
    background-color: #050914 !important;
    background-image:
      radial-gradient(circle at 10% 8%, rgba(0, 240, 255, 0.09), transparent 34%),
      radial-gradient(circle at 90% 10%, rgba(124, 58, 237, 0.11), transparent 38%),
      linear-gradient(rgba(56, 189, 248, 0.035) 1px, transparent 1px),
      linear-gradient(90deg, rgba(56, 189, 248, 0.035) 1px, transparent 1px) !important;
    background-size: 100% 100%, 100% 100%, 38px 38px, 38px 38px !important;
    background-attachment: fixed !important;
    color: #e6f1ff !important;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
  }
  * {
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 240, 255, 0.35) rgba(10, 18, 34, 0.4);
  }
  *::-webkit-scrollbar { width: 6px; height: 6px; }
  *::-webkit-scrollbar-track { background: rgba(10, 18, 34, 0.35); }
  *::-webkit-scrollbar-thumb {
    background: linear-gradient(180deg, rgba(0, 240, 255, 0.48), rgba(124, 58, 237, 0.48));
    border-radius: 999px;
  }
  input, select, textarea, .ant-input, .ant-select-selector, .ant-picker {
    background: rgba(8, 17, 36, 0.88) !important;
    color: #e6f1ff !important;
    border-color: rgba(56, 189, 248, 0.28) !important;
  }
  input::placeholder, textarea::placeholder {
    color: #64748b !important;
  }
  table {
    color: #e2e8f0 !important;
    border-color: rgba(56, 189, 248, 0.16) !important;
  }
  thead th, .ant-table-thead > tr > th {
    background: linear-gradient(180deg, rgba(16, 33, 66, 0.96) 0%, rgba(11, 23, 48, 0.96) 100%) !important;
    color: #7dd3fc !important;
    border-color: rgba(0, 240, 255, 0.28) !important;
  }
  tbody td, .ant-table-tbody > tr > td {
    border-color: rgba(56, 189, 248, 0.12) !important;
  }
  tbody tr:hover td, .ant-table-tbody > tr:hover > td {
    background: rgba(0, 240, 255, 0.08) !important;
  }
  .ant-card, .card, .panel, .ant-modal-content, .ant-drawer-content {
    background:
      linear-gradient(rgba(0,240,255,0.5), rgba(0,240,255,0.5)) top left / 10px 1.5px no-repeat,
      linear-gradient(rgba(0,240,255,0.5), rgba(0,240,255,0.5)) top left / 1.5px 10px no-repeat,
      linear-gradient(rgba(124,58,237,0.45), rgba(124,58,237,0.45)) bottom right / 10px 1.5px no-repeat,
      linear-gradient(rgba(124,58,237,0.45), rgba(124,58,237,0.45)) bottom right / 1.5px 10px no-repeat,
      linear-gradient(155deg, rgba(10, 18, 34, 0.9) 0%, rgba(7, 13, 26, 0.94) 100%) !important;
    border-color: rgba(56, 189, 248, 0.22) !important;
    color: #e6f1ff !important;
  }
  .ant-btn-primary:not(:disabled) {
    background: linear-gradient(135deg, #00e5ff 0%, #2563eb 52%, #7c3aed 100%) !important;
    border-color: rgba(0, 240, 255, 0.45) !important;
    color: #ffffff !important;
    clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
  }
  .ant-btn-default:not(:disabled) {
    background: rgba(12, 24, 48, 0.82) !important;
    border-color: rgba(56, 189, 248, 0.28) !important;
    color: #dbeafe !important;
  }
  /* 自适应暗化节点标记 */
  [data-da-surface="1"] {
    background: rgba(11, 21, 42, 0.88) !important;
    border-color: rgba(56, 189, 248, 0.22) !important;
    box-shadow: 0 6px 20px -10px rgba(0, 0, 0, 0.65) !important;
  }
  [data-da-surface="2"] {
    background: rgba(16, 29, 56, 0.82) !important;
    border-color: rgba(56, 189, 248, 0.2) !important;
  }
  [data-da-ink="light"] {
    color: #e6f1ff !important;
  }
  [data-da-ink="muted"] {
    color: #94a3b8 !important;
  }
</style>
<script id="da-scifi-iframe-script">
(function () {
  function parseRgb(str) {
    if (!str || str === 'transparent') return null;
    var m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  }
  function isNeutralLightBg(c) {
    if (!c || c[3] < 0.72) return false;
    var r = c[0], g = c[1], b = c[2];
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var lum = (0.299 * r + 0.587 * g + 0.114 * b);
    return lum >= 220 && (max - min) <= 28;
  }
  function isVeryDarkText(c) {
    if (!c || c[3] < 0.5) return false;
    var lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
    return lum < 92;
  }
  function isMutedDarkText(c) {
    if (!c || c[3] < 0.5) return false;
    var r = c[0], g = c[1], b = c[2];
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var lum = (0.299 * r + 0.587 * g + 0.114 * b);
    return lum >= 92 && lum < 140 && (max - min) <= 25;
  }
  function normalize() {
    var els = document.querySelectorAll('div, section, article, main, header, aside, nav, form, ul, li, span, p, h1, h2, h3, h4, h5, label, a, button');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.nodeType !== 1) continue;
      var tag = el.tagName;
      var cs = getComputedStyle(el);
      if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA' && !el.getAttribute('data-da-surface')) {
        var bg = parseRgb(cs.backgroundColor);
        if (isNeutralLightBg(bg)) {
          var rect = el.getBoundingClientRect();
          if (rect.width >= 36 && rect.height >= 20) {
            var depth = bg[0] > 246 && bg[1] > 246 && bg[2] > 246 ? '1' : '2';
            el.setAttribute('data-da-surface', depth);
          }
        }
      }
      if (!el.getAttribute('data-da-ink')) {
        var fg = parseRgb(cs.color);
        if (isVeryDarkText(fg)) {
          el.setAttribute('data-da-ink', 'light');
        } else if (isMutedDarkText(fg)) {
          el.setAttribute('data-da-ink', 'muted');
        }
      }
    }
  }
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; normalize(); }, 180);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule);
  } else {
    schedule();
  }
  window.addEventListener('load', schedule);
  var mo = new MutationObserver(schedule);
  if (document.documentElement) {
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
</script>
"""


def inject_scifi_theme(html: str) -> str:
    """Inject the NeonBlade x shadcn-admin Sci-Fi theme into a sub-plugin HTML document."""
    if not html or "da-scifi-iframe-theme" in html:
        return html
    lower = html.lower()
    idx = lower.rfind("</head>")
    if idx != -1:
        return html[:idx] + _SCIFI_SNIPPET + html[idx:]
    idx_body = lower.rfind("</body>")
    if idx_body != -1:
        return html[:idx_body] + _SCIFI_SNIPPET + html[idx_body:]
    return html + _SCIFI_SNIPPET
