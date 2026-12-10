import { App } from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'UPBestKS 月报汇总', version: '1.0.0' }, {});
let state = null;
let activeTab = 'overview';
let skuQuery = '';

const fmtUsd = (n) => {
  const v = Number(n || 0);
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `-$${abs}` : `$${abs}`;
};
const fmtCny = (n, fx) => {
  const v = Number(n || 0) * Number(fx || 6.6);
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `-¥${abs}` : `¥${abs}`;
};
const fmtPct = (n) => `${(Number(n || 0) * 100).toFixed(1)}%`;
const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render() {
  const root = document.getElementById('root');
  if (!state) {
    root.innerHTML = '<div class="loading">正在等待月报数据...</div>';
    return;
  }
  const s = state.summary;
  const p = state.params;
  const fx = p.fxRate || 6.6;

  const monthOpts = (state.months || [])
    .map((m) => `<option value="${esc(m.id)}" ${m.id === state.selectedMonth ? 'selected' : ''}>${esc(m.label)}</option>`)
    .join('');

  const topHtml = `
    <div class="topbar">
      <div class="brand">
        <div class="badge">月报</div>
        <div>
          <h1>UPBestKS 月度运营与损益汇总看板</h1>
          <div class="sub">店铺：宿州图派-US | ${s.parentCount} 个父ASIN / ${s.skuCount} 个MSKU | 刷新于 ${esc(state.refreshedAt)}</div>
        </div>
      </div>
      <div>
        <button id="btn-refresh">↻ 刷新数据源</button>
      </div>
    </div>
    <div class="param-bar">
      <div class="param-item">月份：<select id="sel-month">${monthOpts}</select></div>
      <div class="param-item">FBA($/件)：<input id="inp-fba" type="number" step="0.01" value="${p.fbaFee}" /></div>
      <div class="param-item">采购+头程($/件)：<input id="inp-head" type="number" step="0.01" value="${p.cogsAndHead}" /></div>
      <div class="param-item">佣金比例(%)：<input id="inp-comm" type="number" step="0.5" value="${((p.commissionRate ?? 0.15) * 100).toFixed(1)}" /></div>
      <div class="param-item">汇率：<input id="inp-fx" type="number" step="0.01" value="${fx}" /></div>
      <button class="primary" id="btn-apply">应用参数重算</button>
    </div>
    <div class="tabs">
      ${[
        ['overview', '总览与 P&L 损益'],
        ['models', `分机型 TACoS 与退款 (${state.models.length})`],
        ['colors', `分颜色分析 (${state.colors.length})`],
        ['organic', '自然 vs 广告订单'],
        ['risks', `新老品与预警 (${state.riskSkus.length})`],
        ['skus', `全量 SKU 明细 (${state.skus.length})`],
      ].map(([id, lbl]) => `<button class="tab-btn ${activeTab === id ? 'active' : ''}" data-tab="${id}">${lbl}</button>`).join('')}
    </div>
  `;

  let bodyHtml = '';
  if (activeTab === 'overview') {
    const pnlRows = [
      ['1. 总销售额 (Gross Sales)', s.grossSales, false],
      ['2. 减：商品折扣 / VINE 折让', -s.discount, false],
      ['3. 净销售额 (Net Sales)', s.netSales, true],
      ['4. 减：退款金额 (Refunds)', -s.refund, false],
      ['5. 实收净销售额', s.netAfterRefund, true],
      [`6. 减：FBA 配送费 ($${p.fbaFee.toFixed(2)} × ${s.units})`, -s.fbaFee, false],
      [`7. 减：采购+头程 ($${p.cogsAndHead.toFixed(2)} × ${s.units})`, -s.cogsAndHead, false],
      [`8. 减：平台净佣金 (${((p.commissionRate ?? 0.15) * 100).toFixed(1)}%，含退货返80%)`, -s.commission, false],
      ['9. 广告前毛利（边际贡献）', s.preAdProfit, 'pos'],
      ['10. 减：广告总花费 (SP+SB)', -s.adSpend, false],
      ['11. 运营净利润（全成本）', s.profit, s.profit >= 0 ? 'pos' : 'neg'],
    ];

    const maxNet = Math.max(...state.models.map((m) => m.netSales), 1);

    bodyHtml = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-lbl">净销售额 (Net Sales)</div>
          <div class="kpi-val">${fmtUsd(s.netSales)}</div>
          <div class="kpi-sub">总销 ${fmtUsd(s.grossSales)} | 折扣 ${fmtUsd(s.discount)}</div>
        </div>
        <div class="kpi-card ${s.profit >= 0 ? 'green' : 'red'}">
          <div class="kpi-lbl">运营净利润（全成本）</div>
          <div class="kpi-val ${s.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(s.profit)}</div>
          <div class="kpi-sub">广告前毛利 ${fmtUsd(s.preAdProfit)} | ${fmtCny(s.profit, fx)}</div>
        </div>
        <div class="kpi-card green">
          <div class="kpi-lbl">总销量 / 付费销量</div>
          <div class="kpi-val">${fmtInt(s.units)} <span style="font-size:12px;color:var(--muted)">(${fmtInt(s.paidUnits)}付费)</span></div>
          <div class="kpi-sub">VINE 测评 ${fmtInt(s.vineUnits)} 件 | CVR ${fmtPct(s.cvr)}</div>
        </div>
        <div class="kpi-card amber">
          <div class="kpi-lbl">整店 TACoS / ACoS</div>
          <div class="kpi-val">${fmtPct(s.tacos)} <span style="font-size:12px;color:var(--muted)">(${fmtPct(s.acos)})</span></div>
          <div class="kpi-sub">广告花费 ${fmtUsd(s.adSpend)} | 占总单 ${fmtPct(s.adOrderShare)}</div>
        </div>
        <div class="kpi-card red">
          <div class="kpi-lbl">整店退款率（合并）</div>
          <div class="kpi-val neg">${fmtPct(s.refundRate)}</div>
          <div class="kpi-sub">${s.refundQty} 单 / ${fmtUsd(s.refund)} | 退货 ${s.returnQty}</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <h3><span>月度损益核算表 (P&L)</span><span style="font-size:11px;color:var(--muted)">单位：USD / CNY</span></h3>
          <table>
            <thead><tr><th>损益项目</th><th>金额 (USD)</th><th>人民币 (CNY)</th><th>占净销比</th></tr></thead>
            <tbody>
              ${pnlRows.map(([lbl, val, style]) => `
                <tr class="${style ? 'total-row' : ''}">
                  <td>${esc(lbl)}</td>
                  <td class="${style === 'pos' ? 'pos' : style === 'neg' ? 'neg' : ''}">${fmtUsd(val)}</td>
                  <td>${fmtCny(val, fx)}</td>
                  <td>${s.netSales > 0 ? fmtPct(val / s.netSales) : '0.0%'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div class="panel">
          <h3><span>各机型 TACoS 与退款合并总览</span><span style="font-size:11px;color:var(--muted)">红标：TACoS≥55% 或 退款率≥15%</span></h3>
          <table>
            <thead><tr><th>机型</th><th>销量</th><th>净销售额</th><th>广告花费</th><th>TACoS</th><th>退款量</th><th>退款金额</th><th>退款率</th><th>净利润</th></tr></thead>
            <tbody>
              ${state.models.map((m) => `
                <tr>
                  <td><b>${esc(m.name)}</b></td>
                  <td>${m.units}</td>
                  <td>
                    <div class="bar-wrap">
                      <span>${fmtUsd(m.netSales)}</span>
                      <div class="bar-bg"><div class="bar-fill" style="width:${Math.round((m.netSales / maxNet) * 100)}%"></div></div>
                    </div>
                  </td>
                  <td>${fmtUsd(m.adSpend)}</td>
                  <td><span class="pill ${m.tacos >= 0.55 ? 'pill-red' : m.tacos >= 0.45 ? 'pill-amber' : 'pill-green'}">${fmtPct(m.tacos)}</span></td>
                  <td>${m.refundQty}</td>
                  <td>${fmtUsd(m.refund)}</td>
                  <td><span class="pill ${m.refundRate >= 0.15 ? 'pill-red' : 'pill-green'}">${fmtPct(m.refundRate)}</span></td>
                  <td class="${m.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(m.profit)}</td>
                </tr>
              `).join('')}
              <tr class="total-row">
                <td>合计</td><td>${s.units}</td><td>${fmtUsd(s.netSales)}</td><td>${fmtUsd(s.adSpend)}</td>
                <td>${fmtPct(s.tacos)}</td><td>${s.refundQty}</td><td>${fmtUsd(s.refund)}</td>
                <td>${fmtPct(s.refundRate)}</td><td class="${s.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(s.profit)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  } else if (activeTab === 'models') {
    bodyHtml = `
      <div class="panel">
        <h3><span>分机型全指标排行（含 TACoS 与退款合并）</span></h3>
        <table>
          <thead>
            <tr>
              <th>机型</th><th>SKU</th><th>销量</th><th>VINE</th><th>付费</th><th>净销售额</th>
              <th>退款金额</th><th>退款量</th><th>退款率</th><th>广告花费</th><th>TACoS</th><th>ACoS</th>
              <th>运营净利润</th><th>净利率</th><th>Sessions</th><th>CVR</th><th>FBA可用</th><th>FBA在途</th>
            </tr>
          </thead>
          <tbody>
            ${state.models.map((m) => `
              <tr>
                <td><b>${esc(m.name)}</b></td><td>${m.skuCount}</td><td>${m.units}</td><td>${m.vineUnits}</td><td>${m.paidUnits}</td>
                <td>${fmtUsd(m.netSales)}</td><td>${fmtUsd(m.refund)}</td><td>${m.refundQty}</td>
                <td class="${m.refundRate >= 0.15 ? 'neg' : ''}">${fmtPct(m.refundRate)}</td>
                <td>${fmtUsd(m.adSpend)}</td>
                <td class="${m.tacos >= 0.55 ? 'neg' : ''}">${fmtPct(m.tacos)}</td>
                <td>${fmtPct(m.acos)}</td>
                <td class="${m.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(m.profit)}</td>
                <td class="${m.margin >= 0 ? 'pos' : 'neg'}">${fmtPct(m.margin)}</td>
                <td>${fmtInt(m.sessions)}</td><td>${fmtPct(m.cvr)}</td>
                <td>${fmtInt(m.fbaAvail)}</td><td>${fmtInt(m.fbaInbound)}</td>
              </tr>
            `).join('')}
            <tr class="total-row">
              <td>合计</td><td>${s.skuCount}</td><td>${s.units}</td><td>${s.vineUnits}</td><td>${s.paidUnits}</td>
              <td>${fmtUsd(s.netSales)}</td><td>${fmtUsd(s.refund)}</td><td>${s.refundQty}</td><td>${fmtPct(s.refundRate)}</td>
              <td>${fmtUsd(s.adSpend)}</td><td>${fmtPct(s.tacos)}</td><td>${fmtPct(s.acos)}</td>
              <td class="${s.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(s.profit)}</td><td class="${s.margin >= 0 ? 'pos' : 'neg'}">${fmtPct(s.margin)}</td>
              <td>${fmtInt(s.sessions)}</td><td>${fmtPct(s.cvr)}</td><td>${fmtInt(s.fbaAvail)}</td><td>${fmtInt(s.fbaInbound)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  } else if (activeTab === 'colors') {
    bodyHtml = `
      <div class="panel">
        <h3><span>8 大颜色运营与利润分析</span></h3>
        <table>
          <thead><tr><th>颜色</th><th>SKU数</th><th>销量</th><th>净销售额</th><th>退款金额</th><th>退款量</th><th>退款率</th><th>广告花费</th><th>TACoS</th><th>运营净利润</th><th>净利率</th><th>CVR</th></tr></thead>
          <tbody>
            ${state.colors.map((c) => `
              <tr>
                <td><b>${esc(c.name)}</b></td><td>${c.skuCount}</td><td>${c.units}</td><td>${fmtUsd(c.netSales)}</td>
                <td>${fmtUsd(c.refund)}</td><td>${c.refundQty}</td><td>${fmtPct(c.refundRate)}</td>
                <td>${fmtUsd(c.adSpend)}</td><td>${fmtPct(c.tacos)}</td>
                <td class="${c.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(c.profit)}</td>
                <td class="${c.margin >= 0 ? 'pos' : 'neg'}">${fmtPct(c.margin)}</td>
                <td>${fmtPct(c.cvr)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (activeTab === 'organic') {
    bodyHtml = `
      <div class="kpi-grid">
        <div class="kpi-card green">
          <div class="kpi-lbl">自然订单量 / 占比</div>
          <div class="kpi-val pos">${fmtInt(s.organicOrders || 0)} <span style="font-size:13px">(${fmtPct(s.organicShare || 0)})</span></div>
          <div class="kpi-sub">总订单 ${fmtInt(s.orders)} 单</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">广告订单量 / 占比</div>
          <div class="kpi-val">${fmtInt(s.adOrders)} <span style="font-size:13px">(${fmtPct(s.adOrderShare)})</span></div>
          <div class="kpi-sub">广告花费 ${fmtUsd(s.adSpend)} | ACoS ${fmtPct(s.acos)}</div>
        </div>
        <div class="kpi-card amber">
          <div class="kpi-lbl">广告总销售额 / 本产品直接成交</div>
          <div class="kpi-val">${fmtUsd(s.adSales)}</div>
          <div class="kpi-sub">本产品广告销售额 ${fmtUsd(s.directAdSales || 0)}</div>
        </div>
      </div>
      <div class="panel">
        <h3><span>各机型 自然订单 vs 广告订单 对比</span></h3>
        <table>
          <thead><tr><th>机型</th><th>总订单</th><th>自然订单</th><th>自然占比</th><th>广告订单</th><th>广告占比</th><th>广告花费</th><th>广告销售额</th><th>本产品广告销</th><th>ACoS</th><th>TACoS</th><th>净利润</th></tr></thead>
          <tbody>
            ${state.models.map((m) => `
              <tr>
                <td><b>${esc(m.name)}</b></td><td>${m.orders}</td><td class="pos">${m.organicOrders || 0}</td>
                <td><span class="pill ${(m.organicShare || 0) >= 0.3 ? 'pill-green' : 'pill-amber'}">${fmtPct(m.organicShare || 0)}</span></td>
                <td>${m.adOrders || 0}</td><td>${fmtPct(m.adOrderShare || 0)}</td>
                <td>${fmtUsd(m.adSpend)}</td><td>${fmtUsd(m.adSales)}</td><td>${fmtUsd(m.directAdSales || 0)}</td>
                <td>${fmtPct(m.acos)}</td><td>${fmtPct(m.tacos)}</td>
                <td class="${m.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(m.profit)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="panel">
        <h3><span>各颜色 自然订单 vs 广告订单 对比</span></h3>
        <table>
          <thead><tr><th>颜色</th><th>总订单</th><th>自然订单</th><th>自然占比</th><th>广告订单</th><th>广告占比</th><th>广告花费</th><th>TACoS</th><th>净利润</th></tr></thead>
          <tbody>
            ${state.colors.map((c) => `
              <tr>
                <td><b>${esc(c.name)}</b></td><td>${c.orders}</td><td class="pos">${c.organicOrders || 0}</td>
                <td><span class="pill ${(c.organicShare || 0) >= 0.4 ? 'pill-green' : 'pill-amber'}">${fmtPct(c.organicShare || 0)}</span></td>
                <td>${c.adOrders || 0}</td><td>${fmtPct(c.adOrderShare || 0)}</td>
                <td>${fmtUsd(c.adSpend)}</td><td>${fmtPct(c.tacos)}</td>
                <td class="${c.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(c.profit)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (activeTab === 'risks') {
    bodyHtml = `
      <div class="panel">
        <h3><span>新老品上架批次对比（VINE 测评期 vs 老品）</span></h3>
        <table>
          <thead><tr><th>上架批次</th><th>SKU数</th><th>销量</th><th>VINE销量</th><th>净销售额</th><th>退款金额</th><th>退款率</th><th>广告花费</th><th>TACoS</th><th>运营净利润</th><th>净利率</th></tr></thead>
          <tbody>
            ${state.batches.map((b) => `
              <tr>
                <td><b>${esc(b.name)}</b></td><td>${b.skuCount}</td><td>${b.units}</td><td>${b.vineUnits}</td>
                <td>${fmtUsd(b.netSales)}</td><td>${fmtUsd(b.refund)}</td><td>${fmtPct(b.refundRate)}</td>
                <td>${fmtUsd(b.adSpend)}</td><td>${fmtPct(b.tacos)}</td>
                <td class="${b.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(b.profit)}</td>
                <td class="${b.margin >= 0 ? 'pos' : 'neg'}">${fmtPct(b.margin)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="panel">
        <h3><span>高退款 / 断货 / 零动销预警清单 (${state.riskSkus.length})</span></h3>
        <table>
          <thead><tr><th>预警类型</th><th>MSKU</th><th>品名</th><th>销量</th><th>净销售额</th><th>退款量</th><th>退款金额</th><th>退款率</th><th>广告花费</th><th>FBA可用</th><th>可售天数</th></tr></thead>
          <tbody>
            ${state.riskSkus.map((r) => `
              <tr>
                <td><span class="pill pill-red">${esc(r.riskType)}</span></td>
                <td>${esc(r.msku)}</td><td>${esc(r.name)}</td><td>${r.units}</td><td>${fmtUsd(r.netSales)}</td>
                <td>${r.refundQty}</td><td>${fmtUsd(r.refund)}</td><td class="neg">${fmtPct(r.refundRate)}</td>
                <td>${fmtUsd(r.adSpend)}</td><td>${r.fbaAvail}</td><td>${r.dos}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (activeTab === 'skus') {
    const q = skuQuery.trim().toLowerCase();
    const list = q
      ? state.skus.filter((x) => `${x.msku} ${x.asin} ${x.name} ${x.model} ${x.color}`.toLowerCase().includes(q))
      : state.skus;
    bodyHtml = `
      <div class="panel">
        <h3>
          <span>全量 MSKU 明细 (${list.length} / ${state.skus.length})</span>
          <input id="inp-sku-q" class="search-box" type="text" placeholder="搜索 MSKU / ASIN / 机型 / 颜色..." value="${esc(skuQuery)}" />
        </h3>
        <table>
          <thead>
            <tr>
              <th>MSKU</th><th>机型</th><th>颜色</th><th>销量</th><th>VINE</th><th>净销售额</th>
              <th>退款量</th><th>退款额</th><th>退款率</th><th>广告花费</th><th>TACoS</th><th>运营净利润</th><th>FBA可用</th><th>可售天数</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((x) => `
              <tr>
                <td><b>${esc(x.msku)}</b></td><td>${esc(x.model)}</td><td>${esc(x.color)}</td>
                <td>${x.units}</td><td>${x.vineUnits}</td><td>${fmtUsd(x.netSales)}</td>
                <td>${x.refundQty}</td><td>${fmtUsd(x.refund)}</td>
                <td class="${x.refundRate >= 0.15 ? 'neg' : ''}">${fmtPct(x.refundRate)}</td>
                <td>${fmtUsd(x.adSpend)}</td><td>${fmtPct(x.tacos)}</td>
                <td class="${x.profit >= 0 ? 'pos' : 'neg'}">${fmtUsd(x.profit)}</td>
                <td>${x.fbaAvail}</td><td>${x.dos}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  root.innerHTML = topHtml + bodyHtml;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab;
      render();
    };
  });

  const inpQ = document.getElementById('inp-sku-q');
  if (inpQ) {
    inpQ.oninput = (e) => {
      skuQuery = e.target.value;
      render();
      const el = document.getElementById('inp-sku-q');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };
  }

  document.getElementById('btn-refresh').onclick = () => reloadData();
  document.getElementById('sel-month').onchange = () => reloadData();
  document.getElementById('btn-apply').onclick = () => reloadData(true);
}

async function reloadData(saveNewParams = false) {
  const month = document.getElementById('sel-month')?.value;
  const args = { month };
  if (saveNewParams) {
    args.params = {
      fbaFee: Number(document.getElementById('inp-fba').value || 3.74),
      cogsAndHead: Number(document.getElementById('inp-head').value || 2.00),
      commissionRate: Number(document.getElementById('inp-comm').value || 15) / 100,
      fxRate: Number(document.getElementById('inp-fx').value || 6.60),
    };
  }
  const res = await app.callServerTool({ name: 'get_monthly_report_data', arguments: args });
  if (res?.structuredContent) {
    state = res.structuredContent;
    render();
  }
}

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state = result.structuredContent;
    if (state.initialTab) activeTab = state.initialTab;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) {
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
};

app.connect();
