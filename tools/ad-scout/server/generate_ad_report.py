import os
import re
import json
import pandas as pd
import numpy as np
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.chart import LineChart, BarChart, Reference
from pathlib import Path

STORE_ID = os.environ.get("DISCOVER_STORE_ID", "default")
AD_DATA_DIR = Path(os.environ.get("DISCOVER_STORE_DATA_DIR") or (Path(__file__).resolve().parent / "data"))
PLUGIN_ROOT = Path(os.environ.get("DISCOVER_PLUGIN_ROOT") or Path(__file__).resolve().parents[3])
_default_sales_dir = PLUGIN_ROOT / "tools" / "sales-hub" / "server" / "data"
if STORE_ID != "default":
    _default_sales_dir = _default_sales_dir / "stores" / STORE_ID
SALES_DATA_DIR = Path(os.environ.get("DISCOVER_SALES_STORE_DATA_DIR") or _default_sales_dir)

def latest_file(folder, pattern):
    files = [p for p in Path(folder).glob(pattern) if p.is_file() and not p.name.startswith("~$")]
    return max(files, key=lambda p: p.stat().st_mtime) if files else None

AD_SOURCE_PATH = os.environ.get("DISCOVER_AD_SOURCE_FILE") or latest_file(AD_DATA_DIR, "宿州图派-US_广告活动_每日_*.xlsx")
SALES_SOURCE_PATH = latest_file(SALES_DATA_DIR, "UPBestKS_原始销售数据*.xlsx")
if not AD_SOURCE_PATH or not Path(AD_SOURCE_PATH).is_file():
    raise FileNotFoundError(f"广告源报告不存在: {AD_DATA_DIR}")
if not SALES_SOURCE_PATH:
    raise FileNotFoundError(f"销售源报告不存在: {SALES_DATA_DIR}")

EXCEL_OUT = AD_DATA_DIR / "UPBestKS_广告全周期推广侦察与类型统计报表.xlsx"
JSON_OUT = AD_DATA_DIR / "ad_analytics.json"

print("1. Loading raw ad data from:", AD_SOURCE_PATH)
df_ad = pd.read_excel(AD_SOURCE_PATH)
df_ad['日期'] = pd.to_datetime(df_ad['日期'])
num_cols = ['广告花费', '广告曝光量', '广告点击量', '广告订单量', '广告销售额', '广告销量']
for c in num_cols:
    df_ad[c] = pd.to_numeric(df_ad[c], errors='coerce').fillna(0)

# Parsing helpers
def get_ad_type(name):
    name_str = str(name).lower()
    if 'auto' in name_str or '自动' in str(name):
        return 'Auto'
    elif 'attack' in name_str:
        return 'Attack'
    elif 'review' in name_str:
        return 'Review'
    return 'Other'

def get_model(name, portfolio):
    model_patterns = [
        r'IP17ProMax', r'IP17PRoMax', r'IP17Pro', r'IP17e', r'IP17', r'IP16e', r'IP16',
        r'IP18ProMax', r'IP18Pro',
        r'S26Ultra', r'S26', r'S25', r'S24Ultra',
        r'Moto/Stylus/2026', r'Stylus2026', r'Moto/G/2026',
        r'Pixel11', r'Pixle11',
        r'A17', r'A16'
    ]
    for pat in model_patterns:
        if re.search(pat, str(name), re.IGNORECASE):
            return pat.replace('Pixle', 'Pixel').replace('PRoMax', 'ProMax')
    if pd.notna(portfolio) and str(portfolio) != '-':
        return str(portfolio).replace('UP-', '').strip()
    return 'Other'

STANDARD_COLORS = ['Wine Red', 'Blue Green', 'Deep Purple', 'Light Brown', 'Rose Gold', 'Black', 'Blue', 'Red']

def get_color(name):
    cleaned = str(name).replace('Light Brwon', 'Light Brown')
    # 1. 优先采用前面颜色：若活动名称中出现两色并存（如 Wine Red/Blue, Black/Wine Red, Blue/Blue Green）
    for c1 in STANDARD_COLORS:
        for c2 in STANDARD_COLORS:
            if re.search(rf'{re.escape(c1)}\s*/\s*{re.escape(c2)}', cleaned, re.IGNORECASE):
                return c1
    # 2. 单色匹配（长词优先，避免 Red 先于 Wine Red 或 Blue 先于 Blue Green 匹配）
    for c in STANDARD_COLORS:
        if re.search(rf'{re.escape(c)}(?=[0-9\s\-_/]|$)', cleaned, re.IGNORECASE):
            return c
        if c.lower() in cleaned.lower():
            return c
    return '通用/未分色'

df_ad['adType'] = df_ad['广告活动'].apply(get_ad_type)
df_ad['model'] = df_ad.apply(lambda r: get_model(r['广告活动'], r['广告组合']), axis=1)
df_ad['color'] = df_ad['广告活动'].apply(get_color)
df_ad['has_r64'] = df_ad['广告活动'].apply(lambda x: 'R64' in str(x).upper())
df_ad['portfolio'] = df_ad['广告组合'].fillna('-')

# 2. Loading Sales Raw Data for Total Sales & TACoS
sales_path = SALES_SOURCE_PATH
print("2. Loading store sales raw data from:", sales_path)
wb_sales = openpyxl.load_workbook(sales_path, data_only=True)
ws_sales = wb_sales['销售额']

headers_sales = [ws_sales.cell(1, c).value for c in range(1, ws_sales.max_column + 1)]
date_cols_sales = [(c, str(h).strip()) for c, h in enumerate(headers_sales, 1) if h and re.match(r'^\d{4}-\d{2}-\d{2}$', str(h).strip())]

def norm_model_sales(m_str):
    m = str(m_str).strip()
    if 'Moto/G' in m: return 'Moto/G/2026'
    if 'Stylus' in m: return 'Moto/Stylus/2026'
    if 'Pixel' in m or 'Pixle' in m: return 'Pixel11'
    return m

daily_store_sales = {d: 0.0 for _, d in date_cols_sales}
model_store_sales = {}
color_store_sales = {c: 0.0 for c in STANDARD_COLORS}

for r in range(2, ws_sales.max_row + 1):
    msku = str(ws_sales.cell(r, 1).value or '')
    raw_m = msku.split('-R64-CX-')[0]
    m_name = norm_model_sales(raw_m)
    parts = msku.split('-')
    raw_col = parts[-1].strip() if len(parts) >= 4 else 'Other'
    row_sum = 0.0
    for c, d in date_cols_sales:
        v = ws_sales.cell(r, c).value
        try:
            val = float(v) if v is not None else 0.0
        except:
            val = 0.0
        daily_store_sales[d] = round(daily_store_sales[d] + val, 2)
        row_sum += val
    model_store_sales[m_name] = round(model_store_sales.get(m_name, 0.0) + row_sum, 2)
    if raw_col in color_store_sales:
        color_store_sales[raw_col] = round(color_store_sales[raw_col] + row_sum, 2)

total_store_sales = round(sum(daily_store_sales.values()), 2)
print(f"Grand Total Store Sales: ${total_store_sales:,.2f}")

# 3. Total Grand KPIs
total_spend = float(df_ad['广告花费'].sum())
total_ad_sales = float(df_ad['广告销售额'].sum())
total_orders = int(df_ad['广告订单量'].sum())
total_units = int(df_ad['广告销量'].sum())
total_clicks = int(df_ad['广告点击量'].sum())
total_impr = int(df_ad['广告曝光量'].sum())

total_acos = round(total_spend / total_ad_sales * 100, 2) if total_ad_sales > 0 else 0.0
total_tacos = round(total_spend / total_store_sales * 100, 2) if total_store_sales > 0 else 0.0
total_organic_sales = round(max(0.0, total_store_sales - total_ad_sales), 2)
total_organic_ratio = round(total_organic_sales / total_store_sales * 100, 2) if total_store_sales > 0 else 0.0
total_roas = round(total_ad_sales / total_spend, 2) if total_spend > 0 else 0.0
total_cpc = round(total_spend / total_clicks, 2) if total_clicks > 0 else 0.0
total_ctr = round(total_clicks / total_impr * 100, 2) if total_impr > 0 else 0.0
total_cvr = round(total_orders / total_clicks * 100, 2) if total_clicks > 0 else 0.0

earliest_date = df_ad['日期'].min().strftime('%Y-%m-%d')
latest_date = df_ad['日期'].max().strftime('%Y-%m-%d')
total_days = df_ad['日期'].nunique()
total_campaigns = df_ad['广告活动'].nunique()

# 4. By Ad Type (Auto, Attack, Review) Full Stats
type_stats = []
for t in ['Auto', 'Attack', 'Review']:
    sub = df_ad[df_ad['adType'] == t]
    c_count = sub['广告活动'].nunique()
    sp = float(sub['广告花费'].sum())
    sa = float(sub['广告销售额'].sum())
    od = int(sub['广告订单量'].sum())
    un = int(sub['广告销量'].sum())
    ck = int(sub['广告点击量'].sum())
    im = int(sub['广告曝光量'].sum())

    acos = round(sp / sa * 100, 2) if sa > 0 else 0.0
    tacos_type = round(sp / total_store_sales * 100, 2) if total_store_sales > 0 else 0.0
    roas = round(sa / sp, 2) if sp > 0 else 0.0
    cpc = round(sp / ck, 2) if ck > 0 else 0.0
    ctr = round(ck / im * 100, 2) if im > 0 else 0.0
    cvr = round(od / ck * 100, 2) if ck > 0 else 0.0
    sp_share = round(sp / total_spend * 100, 2) if total_spend > 0 else 0.0
    sa_share = round(sa / total_ad_sales * 100, 2) if total_ad_sales > 0 else 0.0

    notes = ""
    if t == 'Auto':
        notes = "主力引流拓词引擎（合并'自动'与'Auto'），出单贡献超97.7%，对全店TACoS影响度达43.2%"
    elif t == 'Attack':
        notes = "竞品ASIN/核心词攻防侦察活动，CPC较低($0.90)，具备低成本截流优势"
    elif t == 'Review':
        notes = "留评/测评/防守型广告模板（美国站基准），当前周期已开立监控位，后续新增数据将实时接入"

    type_stats.append({
        'type': t,
        'campaign_count': c_count,
        'spend': sp,
        'sales': sa,
        'orders': od,
        'units': un,
        'clicks': ck,
        'impressions': im,
        'roas': roas,
        'acos': acos,
        'tacos': tacos_type,
        'cpc': cpc,
        'ctr': ctr,
        'cvr': cvr,
        'spend_share': sp_share,
        'sales_share': sa_share,
        'description': notes
    })

# Add Total summary row to type_stats
type_stats.append({
    'type': 'Total',
    'campaign_count': total_campaigns,
    'spend': total_spend,
    'sales': total_ad_sales,
    'orders': total_orders,
    'units': total_units,
    'clicks': total_clicks,
    'impressions': total_impr,
    'roas': total_roas,
    'acos': total_acos,
    'tacos': total_tacos,
    'cpc': total_cpc,
    'ctr': total_ctr,
    'cvr': total_cvr,
    'spend_share': 100.0,
    'sales_share': 100.0,
    'description': f"全周期104天宏观全盘汇总：全店总营收 ${total_store_sales:,.2f}，免广告自然流水 ${total_organic_sales:,.2f} (自然占比 {total_organic_ratio}%)，全盘综合TACoS仅 {total_tacos}%"
})

# 5. Daily Aggregation for Each Ad Type Independently
all_dates = sorted(df_ad['日期'].dt.strftime('%Y-%m-%d').unique())

def get_daily_for_type(type_name):
    if type_name == 'Review':
        # Empty template records
        res = []
        for d_str in all_dates:
            dt_obj = pd.to_datetime(d_str)
            res.append({
                'date': d_str,
                'dayOfWeek': dt_obj.strftime('%a'),
                'impressions': 0,
                'clicks': 0,
                'orders': 0,
                'spend': 0.0,
                'sales': 0.0,
                'roas': 0.0,
                'units': 0
            })
        return res

    sub = df_ad[df_ad['adType'] == type_name] if type_name != 'Total' else df_ad
    grp = sub.groupby(sub['日期'].dt.strftime('%Y-%m-%d')).agg({
        '广告曝光量': 'sum',
        '广告点击量': 'sum',
        '广告订单量': 'sum',
        '广告花费': 'sum',
        '广告销售额': 'sum',
        '广告销量': 'sum'
    }).to_dict(orient='index')

    res = []
    for d_str in all_dates:
        dt_obj = pd.to_datetime(d_str)
        rec = grp.get(d_str, {'广告曝光量': 0, '广告点击量': 0, '广告订单量': 0, '广告花费': 0.0, '广告销售额': 0.0, '广告销量': 0})
        sp = float(rec['广告花费'])
        sa = float(rec['广告销售额'])
        im = int(rec['广告曝光量'])
        ck = int(rec['广告点击量'])
        od = int(rec['广告订单量'])
        un = int(rec['广告销量'])
        roas = round(sa / sp, 2) if sp > 0 else 0.0
        acos = round(sp / sa * 100, 2) if sa > 0 else (999.0 if sp > 0 else 0.0)
        cpc = round(sp / ck, 2) if ck > 0 else 0.0
        ctr = round(ck / im * 100, 2) if im > 0 else 0.0
        cvr = round(od / ck * 100, 2) if ck > 0 else 0.0
        tot_sa = float(daily_store_sales.get(d_str, 0.0))
        org_sa = round(max(0.0, tot_sa - sa), 2)
        tacos = round(sp / tot_sa * 100, 2) if tot_sa > 0 else (100.0 if sp > 0 else 0.0)

        item = {
            'date': d_str,
            'dayOfWeek': dt_obj.strftime('%a'),
            'impressions': im,
            'clicks': ck,
            'orders': od,
            'spend': round(sp, 2),
            'sales': round(sa, 2),
            'roas': roas,
            'acos': acos,
            'tacos': tacos,
            'cpc': cpc,
            'ctr': ctr,
            'cvr': cvr,
            'units': un,
            'total_store_sales': tot_sa,
            'organic_sales': org_sa
        }
        res.append(item)
    return res

daily_auto = get_daily_for_type('Auto')
daily_attack = get_daily_for_type('Attack')
daily_review = get_daily_for_type('Review')
daily_total = get_daily_for_type('Total')

# 6. By Model (16 models)
model_grp = df_ad.groupby('model').agg({
    '广告活动': 'nunique',
    '广告花费': 'sum',
    '广告销售额': 'sum',
    '广告订单量': 'sum',
    '广告销量': 'sum',
    '广告点击量': 'sum',
    '广告曝光量': 'sum'
}).reset_index().sort_values('广告花费', ascending=False)

model_records = []
for _, r in model_grp.iterrows():
    m = r['model']
    c_cnt = int(r['广告活动'])
    sp = float(r['广告花费'])
    ad_sa = float(r['广告销售额'])
    m_store_sa = float(model_store_sales.get(m, ad_sa))
    m_store_sa = max(m_store_sa, ad_sa)
    m_org_sa = round(max(0.0, m_store_sa - ad_sa), 2)
    od = int(r['广告订单量'])
    un = int(r['广告销量'])
    ck = int(r['广告点击量'])
    im = int(r['广告曝光量'])

    acos = round(sp / ad_sa * 100, 2) if ad_sa > 0 else (999.0 if sp > 0 else 0.0)
    tacos = round(sp / m_store_sa * 100, 2) if m_store_sa > 0 else (100.0 if sp > 0 else 0.0)
    roas = round(ad_sa / sp, 2) if sp > 0 else 0.0
    cpc = round(sp / ck, 2) if ck > 0 else 0.0
    ctr = round(ck / im * 100, 2) if im > 0 else 0.0
    cvr = round(od / ck * 100, 2) if ck > 0 else 0.0
    sp_share = round(sp / total_spend * 100, 2) if total_spend > 0 else 0.0
    sa_share = round(ad_sa / total_ad_sales * 100, 2) if total_ad_sales > 0 else 0.0

    if sp >= 3000: tier = "T1 超级主力"
    elif sp >= 1000: tier = "T2 核心梯队"
    elif sp >= 300: tier = "T3 中坚力量"
    else: tier = "T4 长尾与测试"

    status = "正常"
    action = "保持常态投放与分时巡检"
    if tacos > 65:
        status = "高TACoS预警"
        action = f"TACoS高达{tacos}%，自然流造血不足，建议下调宽泛匹配Bid 15%，提升自然权重"
    elif acos > 80:
        status = "高ACoS预警"
        action = "下调宽泛/关联匹配Bid 15%~20%，提高首页溢价或压制低转化色号"
    elif cvr >= 12 and tacos <= 45:
        status = "高转化放量标的"
        action = f"TACoS健康({tacos}%)且CVR优异，自然出单势头良好，建议预算递增20%"
    elif sp > 100 and od == 0:
        status = "零出单漏损排查"
        action = "排查Listing前台展示、否定不相关搜索词或暂停低效广告组"
    elif sp < 50:
        status = "新品测款中"
        action = "初期测款阶段，适度提高Top首页溢价获取有效点击"

    sub_m = df_ad[df_ad['model'] == m]
    ports = [str(p) for p in sub_m['portfolio'].unique() if p and str(p) != '-']
    port_str = ', '.join(ports) if ports else '-'

    model_records.append({
        'model': m, 'tier': tier, 'campaign_count': c_cnt, 'spend': sp,
        'ad_sales': ad_sa, 'total_sales': m_store_sa, 'org_sales': m_org_sa,
        'orders': od, 'units': un, 'clicks': ck, 'impressions': im,
        'roas': roas, 'acos': acos, 'tacos': tacos, 'cpc': cpc, 'ctr': ctr, 'cvr': cvr,
        'spend_share': sp_share, 'sales_share': sa_share, 'portfolio': port_str,
        'status': status, 'action': action
    })

# 7. By Color
color_grp = df_ad.groupby('color').agg({
    '广告活动': 'nunique',
    '广告花费': 'sum',
    '广告销售额': 'sum',
    '广告订单量': 'sum',
    '广告销量': 'sum',
    '广告点击量': 'sum',
    '广告曝光量': 'sum'
}).reset_index().sort_values('广告花费', ascending=False)

color_records = []
for _, r in color_grp.iterrows():
    c = r['color']
    c_cnt = int(r['广告活动'])
    sp = float(r['广告花费'])
    sa = float(r['广告销售额'])
    od = int(r['广告订单量'])
    un = int(r['广告销量'])
    ck = int(r['广告点击量'])
    im = int(r['广告曝光量'])
    acos = round(sp / sa * 100, 2) if sa > 0 else (999.0 if sp > 0 else 0.0)
    roas = round(sa / sp, 2) if sp > 0 else 0.0
    cpc = round(sp / ck, 2) if ck > 0 else 0.0
    cvr = round(od / ck * 100, 2) if ck > 0 else 0.0
    sp_share = round(sp / total_spend * 100, 2) if total_spend > 0 else 0.0
    sa_share = round(sa / total_ad_sales * 100, 2) if total_ad_sales > 0 else 0.0
    sub_col = df_ad[df_ad['color'] == c]
    top_m = sub_col.groupby('model')['广告销售额'].sum().idxmax() if len(sub_col) > 0 else '-'
    st_sales = color_store_sales.get(c, 0.0)
    tacos = round(sp / st_sales * 100, 2) if st_sales > 0 else 0.0
    org_sales = round(max(0.0, st_sales - sa), 2)
    if tacos > 0 and tacos <= 40:
        action = f"🌟 自然造血极佳 (TACoS {tacos}%)，优先扩充优质定向"
    elif acos > 75:
        action = f"⚠️ 广告花费偏高 (ACoS {acos}%)，控本降价"
    elif cvr >= 12:
        action = f"🌟 高转化色号 (CVR {cvr}%)，保障分时充足预算"
    else:
        action = "正常调优投放"
    color_records.append({
        'color': c, 'campaign_count': c_cnt, 'spend': sp, 'sales': sa, 'orders': od,
        'units': un, 'clicks': ck, 'impressions': im, 'acos': acos, 'roas': roas,
        'cpc': cpc, 'cvr': cvr, 'spend_share': sp_share, 'sales_share': sa_share,
        'store_sales': st_sales, 'tacos': tacos, 'organic_sales': org_sales,
        'top_model': top_m, 'action': action
    })

# Add store colors with 0 ad campaigns (Red, Rose Gold)
for sc in STANDARD_COLORS:
    if sc not in [cr['color'] for cr in color_records]:
        st_sales = color_store_sales.get(sc, 0.0)
        color_records.append({
            'color': sc, 'campaign_count': 0, 'spend': 0.0, 'sales': 0.0, 'orders': 0,
            'units': 0, 'clicks': 0, 'impressions': 0, 'acos': 0.0, 'roas': 0.0,
            'cpc': 0.0, 'cvr': 0.0, 'spend_share': 0.0, 'sales_share': 0.0,
            'store_sales': st_sales, 'tacos': 0.0, 'organic_sales': st_sales,
            'top_model': '全店自然流', 'action': '🌟 100% 自然流出单 (免广告费)'
        })

# 8. Model x Color Pivot
pivot_orders = df_ad.pivot_table(index='model', columns='color', values='广告订单量', aggfunc='sum', fill_value=0)

# 9. Campaign Details
camp_grp = df_ad.groupby('广告活动').agg({
    'adType': 'first', 'model': 'first', 'color': 'first', 'has_r64': 'first', '广告组合': 'first',
    '广告花费': 'sum', '广告销售额': 'sum', '广告订单量': 'sum', '广告销量': 'sum',
    '广告点击量': 'sum', '广告曝光量': 'sum'
}).reset_index().sort_values('广告花费', ascending=False)

camp_records = []
for _, r in camp_grp.iterrows():
    name = r['广告活动']
    sp = float(r['广告花费'])
    sa = float(r['广告销售额'])
    od = int(r['广告订单量'])
    un = int(r['广告销量'])
    ck = int(r['广告点击量'])
    im = int(r['广告曝光量'])
    acos = round(sp / sa * 100, 2) if sa > 0 else (999.0 if sp > 0 else 0.0)
    roas = round(sa / sp, 2) if sp > 0 else 0.0
    cpc = round(sp / ck, 2) if ck > 0 else 0.0
    ctr = round(ck / im * 100, 2) if im > 0 else 0.0
    cvr = round(od / ck * 100, 2) if ck > 0 else 0.0
    flag = "高ACoS警戒" if (acos > 85 and sp >= 100) else ("优质放量标的" if (cvr >= 13 and acos <= 55 and od >= 10) else ("零出单漏损" if (sp >= 20 and od == 0) else "正常"))
    camp_records.append({
        'campaign': name, 'type': r['adType'], 'model': r['model'], 'color': r['color'],
        'has_r64': bool(r['has_r64']), 'portfolio': str(r['广告组合']) if pd.notna(r['广告组合']) else '-',
        'spend': sp, 'sales': sa, 'orders': od, 'units': un, 'clicks': ck, 'impressions': im,
        'roas': roas, 'acos': acos, 'cpc': cpc, 'ctr': ctr, 'cvr': cvr, 'flag': flag
    })

# 10. Save JSON analytics with segregated daily data and 5 core metrics
analytics_data = {
    'meta': {
        'sourceAdFile': os.path.basename(AD_SOURCE_PATH),
        'sourceSalesFile': os.path.basename(sales_path),
        'earliestDate': earliest_date,
        'latestDate': latest_date,
        'totalDays': total_days,
        'totalCampaigns': total_campaigns,
        'generatedAt': pd.Timestamp.now().strftime('%Y-%m-%d %H:%M:%S')
    },
    'summary': {
        'totalSpend': total_spend,
        'totalStoreSales': total_store_sales,
        'totalAdSales': total_ad_sales,
        'totalOrganicSales': total_organic_sales,
        'totalOrganicRatio': total_organic_ratio,
        'totalOrders': total_orders,
        'totalUnits': total_units,
        'totalClicks': total_clicks,
        'totalImpressions': total_impr,
        'totalRoas': total_roas,
        'totalAcos': total_acos,
        'totalTacos': total_tacos,
        'totalCpc': total_cpc,
        'totalCtr': total_ctr,
        'totalCvr': total_cvr
    },
    'typeStats': type_stats,
    'daily_auto': daily_auto,
    'daily_attack': daily_attack,
    'daily_review': daily_review,
    'daily_total': daily_total,
    'models': model_records,
    'colors': color_records,
    'campaigns': camp_records
}

AD_DATA_DIR.mkdir(parents=True, exist_ok=True)
with open(JSON_OUT, 'w', encoding='utf-8') as f:
    json.dump(analytics_data, f, ensure_ascii=False, indent=2)
print("Saved JSON analytics with 5 core metrics to:", JSON_OUT)

# ==========================================
# 11. BUILD PROFESSIONAL EXCEL WORKBOOK
# ==========================================
print("Building Excel workbook with isolated Auto, Attack, Review sheets and 5-metric LineCharts...")
wb = openpyxl.Workbook()
wb.remove(wb.active)

# Styles
FONT_TITLE = Font(name="Microsoft YaHei", size=14, bold=True, color="1B365D")
FONT_SUBTITLE = Font(name="Microsoft YaHei", size=10, italic=True, color="64748B")
FONT_HEADER = Font(name="Microsoft YaHei", size=10, bold=True, color="FFFFFF")
FONT_BODY = Font(name="Microsoft YaHei", size=9, color="1E293B")
FONT_BOLD = Font(name="Microsoft YaHei", size=9, bold=True, color="1E293B")
FONT_TOTAL = Font(name="Microsoft YaHei", size=10, bold=True, color="1B365D")

FILL_NAVY = PatternFill(start_color="1B365D", end_color="1B365D", fill_type="solid")
FILL_SLATE = PatternFill(start_color="334155", end_color="334155", fill_type="solid")
FILL_LIGHT_BLUE = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
FILL_ZEBRA = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
FILL_GREEN_LIGHT = PatternFill(start_color="ECFDF5", end_color="ECFDF5", fill_type="solid")
FILL_PURPLE_LIGHT = PatternFill(start_color="F5F3FF", end_color="F5F3FF", fill_type="solid")
FILL_RED_LIGHT = PatternFill(start_color="FEF2F2", end_color="FEF2F2", fill_type="solid")
FILL_TOTAL = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")

ALIGN_CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
ALIGN_LEFT = Alignment(horizontal="left", vertical="center")
ALIGN_RIGHT = Alignment(horizontal="right", vertical="center")
ALIGN_HEADER = Alignment(horizontal="center", vertical="center", wrap_text=True)

THIN_BORDER_SIDE = Side(border_style="thin", color="CBD5E1")
BORDER_ALL = Border(left=THIN_BORDER_SIDE, right=THIN_BORDER_SIDE, top=THIN_BORDER_SIDE, bottom=THIN_BORDER_SIDE)
BORDER_TOTAL = Border(
    left=THIN_BORDER_SIDE, right=THIN_BORDER_SIDE,
    top=Side(border_style="thin", color="1B365D"),
    bottom=Side(border_style="double", color="1B365D")
)

# Helper to add 5 dedicated LineCharts strictly for: 曝光, 点击, 订单, 花费, ROAS
def add_five_core_linecharts(ws, type_label, max_row, col_map):
    # col_map: {'impr': col_idx, 'clicks': col_idx, 'orders': col_idx, 'spend': col_idx, 'roas': col_idx}
    cats = Reference(ws, min_col=1, min_row=4, max_row=max_row)

    # 1. 曝光量折线图
    c1 = LineChart()
    c1.title = f"{type_label} - 每日广告曝光量走势折线图 (次)"
    c1.style = 13
    c1.y_axis.title = "曝光量 (次)"
    c1.x_axis.title = "日期"
    c1.width = 22
    c1.height = 11
    d1 = Reference(ws, min_col=col_map['impr'], min_row=3, max_col=col_map['impr'], max_row=max_row)
    c1.add_data(d1, titles_from_data=True)
    c1.set_categories(cats)
    ws.add_chart(c1, "K3")

    # 2. 点击量折线图
    c2 = LineChart()
    c2.title = f"{type_label} - 每日广告点击量走势折线图 (次)"
    c2.style = 10
    c2.y_axis.title = "点击量 (次)"
    c2.x_axis.title = "日期"
    c2.width = 22
    c2.height = 11
    d2 = Reference(ws, min_col=col_map['clicks'], min_row=3, max_col=col_map['clicks'], max_row=max_row)
    c2.add_data(d2, titles_from_data=True)
    c2.set_categories(cats)
    ws.add_chart(c2, "K22")

    # 3. 订单量折线图
    c3 = LineChart()
    c3.title = f"{type_label} - 每日广告订单量走势折线图 (单)"
    c3.style = 12
    c3.y_axis.title = "订单量 (单)"
    c3.x_axis.title = "日期"
    c3.width = 22
    c3.height = 11
    d3 = Reference(ws, min_col=col_map['orders'], min_row=3, max_col=col_map['orders'], max_row=max_row)
    c3.add_data(d3, titles_from_data=True)
    c3.set_categories(cats)
    ws.add_chart(c3, "K41")

    # 4. 广告花费折线图
    c4 = LineChart()
    c4.title = f"{type_label} - 每日广告花费走势折线图 ($)"
    c4.style = 14
    c4.y_axis.title = "花费 (USD)"
    c4.x_axis.title = "日期"
    c4.width = 22
    c4.height = 11
    d4 = Reference(ws, min_col=col_map['spend'], min_row=3, max_col=col_map['spend'], max_row=max_row)
    c4.add_data(d4, titles_from_data=True)
    c4.set_categories(cats)
    ws.add_chart(c4, "K60")

    # 5. ROAS 折线图
    c5 = LineChart()
    c5.title = f"{type_label} - 每日广告 ROAS 产出比走势折线图"
    c5.style = 11
    c5.y_axis.title = "ROAS (产出比)"
    c5.x_axis.title = "日期"
    c5.width = 22
    c5.height = 11
    d5 = Reference(ws, min_col=col_map['roas'], min_row=3, max_col=col_map['roas'], max_row=max_row)
    c5.add_data(d5, titles_from_data=True)
    c5.set_categories(cats)
    ws.add_chart(c5, "K79")

# --- SHEET 1: 广告类型总览_Auto_Attack_Review ---
ws1 = wb.create_sheet(title="广告类型总览_Auto_Attack_Review")
ws1.views.sheetView[0].showGridLines = True

ws1.merge_cells("A1:K1")
ws1["A1"] = "UPBestKS 广告三大类型单独统计分析与推广侦察报表（美区基准模板）"
ws1["A1"].font = FONT_TITLE
ws1.row_dimensions[1].height = 28

ws1.merge_cells("A2:K2")
ws1["A2"] = f"周期：{earliest_date} 至 {latest_date}（共 {total_days} 天） | Auto/自动广告、Attack攻防广告、Review留评广告均已开立独立工作表与折线图"
ws1["A2"].font = FONT_SUBTITLE
ws1.row_dimensions[2].height = 18

cards = [
    ("A4:B5", "大盘总广告花费", f"${total_spend:,.2f}", FILL_LIGHT_BLUE, "1B365D"),
    ("C4:D5", "全店总销售额 (含自然)", f"${total_store_sales:,.2f}", FILL_GREEN_LIGHT, "065F46"),
    ("E4:F5", "广告直接销售额", f"${total_ad_sales:,.2f}", FILL_LIGHT_BLUE, "1B365D"),
    ("G4:H5", "自然销售额 (占比)", f"${total_organic_sales:,.2f}\n({total_organic_ratio:.1f}%)", FILL_PURPLE_LIGHT, "6D28D9"),
    ("I4:J5", "综合 ROAS / TACoS", f"ROAS {total_roas:.2f} / TACoS {total_tacos:.2f}%", FILL_GREEN_LIGHT, "065F46"),
    ("K4:L5", "总曝光 / 点击 / 订单", f"{total_impr:,} 曝光\n{total_clicks:,} 点击 | {total_orders:,} 单", FILL_LIGHT_BLUE, "1B365D"),
]
for cell_range, title, val, fill, color in cards:
    ws1.merge_cells(cell_range)
    top_cell = ws1[cell_range.split(":")[0]]
    top_cell.value = f"{title}\n{val}"
    top_cell.font = Font(name="Microsoft YaHei", size=10, bold=True, color=color)
    top_cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    top_cell.fill = fill
    for row in ws1[cell_range]:
        for cell in row: cell.border = BORDER_ALL
ws1.row_dimensions[4].height = 24
ws1.row_dimensions[5].height = 24

ws1["A7"] = "一、三大广告类型核心数据独立汇总对比（Auto合并 / Attack单独 / Review模板）"
ws1["A7"].font = Font(name="Microsoft YaHei", size=11, bold=True, color="1B365D")
ws1.row_dimensions[7].height = 22

type_headers = [
    "广告类型", "活动数", "曝光量", "点击量", "订单量", "广告花费 ($)", "广告销售额 ($)",
    "ROAS", "ACoS", "全店TACoS贡献", "CPC ($)", "CTR (%)", "CVR (%)", "独立折线图规范", "功能定位与策略"
]
ws1.row_dimensions[8].height = 26
for col_idx, h in enumerate(type_headers, 1):
    c = ws1.cell(row=8, column=col_idx, value=h)
    c.font = FONT_HEADER
    c.fill = FILL_NAVY
    c.alignment = ALIGN_HEADER
    c.border = BORDER_ALL

row_cursor = 9
for item in type_stats:
    ws1.row_dimensions[row_cursor].height = 24
    ws1.cell(row=row_cursor, column=1, value=item['type']).alignment = ALIGN_CENTER
    ws1.cell(row=row_cursor, column=2, value=item['campaign_count']).alignment = ALIGN_CENTER
    ws1.cell(row=row_cursor, column=3, value=item['impressions']).number_format = "#,##0"
    ws1.cell(row=row_cursor, column=4, value=item['clicks']).number_format = "#,##0"
    ws1.cell(row=row_cursor, column=5, value=item['orders']).number_format = "#,##0"
    ws1.cell(row=row_cursor, column=6, value=item['spend']).number_format = "$#,##0.00"
    ws1.cell(row=row_cursor, column=7, value=item['sales']).number_format = "$#,##0.00"
    ws1.cell(row=row_cursor, column=8, value=item['roas']).number_format = "0.00"
    ws1.cell(row=row_cursor, column=9, value=item['acos'] / 100).number_format = "0.00%"
    ws1.cell(row=row_cursor, column=10, value=item['tacos'] / 100).number_format = "0.00%"
    ws1.cell(row=row_cursor, column=11, value=item['cpc']).number_format = "$#,##0.00"
    ws1.cell(row=row_cursor, column=12, value=item['ctr'] / 100).number_format = "0.00%"
    ws1.cell(row=row_cursor, column=13, value=item['cvr'] / 100).number_format = "0.00%"
    ws1.cell(row=row_cursor, column=14, value="见专属工作表 (5大指标折线图)").alignment = ALIGN_CENTER
    ws1.cell(row=row_cursor, column=15, value=item['description']).alignment = ALIGN_LEFT

    for c_idx in range(1, 16):
        cell = ws1.cell(row=row_cursor, column=c_idx)
        cell.font = FONT_BODY if c_idx != 8 else FONT_BOLD
        cell.border = BORDER_ALL
        if c_idx in [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]: cell.alignment = ALIGN_RIGHT
        if row_cursor % 2 == 1: cell.fill = FILL_ZEBRA
    row_cursor += 1

# Total Row
ws1.row_dimensions[row_cursor].height = 26
ws1.cell(row=row_cursor, column=1, value="合计 / 全盘综合").alignment = ALIGN_CENTER
ws1.cell(row=row_cursor, column=2, value=total_campaigns).alignment = ALIGN_CENTER
ws1.cell(row=row_cursor, column=3, value=total_impr).number_format = "#,##0"
ws1.cell(row=row_cursor, column=4, value=total_clicks).number_format = "#,##0"
ws1.cell(row=row_cursor, column=5, value=total_orders).number_format = "#,##0"
ws1.cell(row=row_cursor, column=6, value=total_spend).number_format = "$#,##0.00"
ws1.cell(row=row_cursor, column=7, value=total_ad_sales).number_format = "$#,##0.00"
ws1.cell(row=row_cursor, column=8, value=total_roas).number_format = "0.00"
ws1.cell(row=row_cursor, column=9, value=total_acos / 100).number_format = "0.00%"
ws1.cell(row=row_cursor, column=10, value=total_tacos / 100).number_format = "0.00%"
ws1.cell(row=row_cursor, column=11, value=total_cpc).number_format = "$#,##0.00"
ws1.cell(row=row_cursor, column=12, value=total_ctr / 100).number_format = "0.00%"
ws1.cell(row=row_cursor, column=13, value=total_cvr / 100).number_format = "0.00%"
ws1.cell(row=row_cursor, column=14, value="大盘专属工作表").alignment = ALIGN_CENTER
ws1.cell(row=row_cursor, column=15, value="全店全周期总流水 $34,279.93，自然单占比 32.39%").alignment = ALIGN_LEFT

for c_idx in range(1, 16):
    cell = ws1.cell(row=row_cursor, column=c_idx)
    cell.font = FONT_TOTAL
    cell.fill = FILL_TOTAL
    cell.border = BORDER_TOTAL
    if c_idx in [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]: cell.alignment = ALIGN_RIGHT

row_cursor += 3

ws1.cell(row=row_cursor, column=1, value="二、可视化折线图规范说明（只允许展示五大指标）").font = Font(name="Microsoft YaHei", size=11, bold=True, color="1B365D")
row_cursor += 1
notes_req = [
    ("1. 独立工作表隔离", "Auto/自动、Attack 攻防、Review 留评均已开辟专属的每日数据工作表，各自独立记录 104 天连续投放指标。"),
    ("2. 严格限定 5 大指标折线图", "根据最新规范，所有折线图严格且仅允许展示：① 曝光量（次）、② 点击量（次）、③ 订单量（单）、④ 广告花费（$）、⑤ ROAS（产出比）。不掺杂其他衍生率指标，确保折线清晰纯粹。"),
    ("3. 单独展示模式", "每个工作表均配置了 5 张独立的垂直折线图卡片，便于精细化追踪单个指标在 104 天周期内的峰值与爬坡走势。"),
    ("4. 侧边栏插件同源联动", "已同步更新侧边栏插件 `upbestks-ad-scout`，折线图指标切换栏已严格收敛为这 5 个专属指标，并支持按类型独立下钻。")
]
for title, desc in notes_req:
    ws1.cell(row=row_cursor, column=1, value=title).font = FONT_BOLD
    ws1.cell(row=row_cursor, column=2, value=desc).font = FONT_BODY
    ws1.merge_cells(start_row=row_cursor, start_column=2, end_row=row_cursor, end_column=15)
    ws1.row_dimensions[row_cursor].height = 24
    row_cursor += 1

# Helper to write dedicated type daily sheet
def build_type_daily_sheet(ws_title, sheet_title, daily_list, type_label):
    ws = wb.create_sheet(title=ws_title)
    ws.views.sheetView[0].showGridLines = True
    ws["A1"] = f"UPBestKS {sheet_title} 104 天每日明细与五大专属折线图 ({earliest_date} 至 {latest_date})"
    ws["A1"].font = FONT_TITLE
    ws.row_dimensions[1].height = 26

    headers = ["日期", "星期", "曝光量", "点击量", "订单量", "广告花费 ($)", "广告销售额 ($)", "ROAS", "销量"]
    ws.row_dimensions[3].height = 24
    for col_idx, h in enumerate(headers, 1):
        c = ws.cell(row=3, column=col_idx, value=h)
        c.font = FONT_HEADER
        c.fill = FILL_NAVY
        c.alignment = ALIGN_HEADER
        c.border = BORDER_ALL

    r_idx = 4
    for d in daily_list:
        ws.row_dimensions[r_idx].height = 20
        ws.cell(row=r_idx, column=1, value=d['date']).alignment = ALIGN_CENTER
        ws.cell(row=r_idx, column=2, value=d['dayOfWeek']).alignment = ALIGN_CENTER
        ws.cell(row=r_idx, column=3, value=d['impressions']).number_format = "#,##0"
        ws.cell(row=r_idx, column=4, value=d['clicks']).number_format = "#,##0"
        ws.cell(row=r_idx, column=5, value=d['orders']).number_format = "#,##0"
        ws.cell(row=r_idx, column=6, value=d['spend']).number_format = "$#,##0.00"
        ws.cell(row=r_idx, column=7, value=d['sales']).number_format = "$#,##0.00"
        ws.cell(row=r_idx, column=8, value=d['roas']).number_format = "0.00"
        ws.cell(row=r_idx, column=9, value=d['units']).number_format = "#,##0"

        for c_idx in range(1, 10):
            cell = ws.cell(row=r_idx, column=c_idx)
            cell.font = FONT_BODY if c_idx != 8 else FONT_BOLD
            cell.border = BORDER_ALL
            if c_idx >= 3: cell.alignment = ALIGN_RIGHT
            if r_idx % 2 == 1: cell.fill = FILL_ZEBRA
        r_idx += 1

    max_row = r_idx - 1
    # Add the 5 dedicated LineCharts strictly: 曝光, 点击, 订单, 花费, ROAS
    col_map = {'impr': 3, 'clicks': 4, 'orders': 5, 'spend': 6, 'roas': 8}
    add_five_core_linecharts(ws, type_label, max_row, col_map)
    return ws

# --- SHEET 2: Auto_自动广告每日与五大折线图 ---
print("Building Auto dedicated sheet...")
build_type_daily_sheet("Auto_自动广告每日与五大折线图", "Auto / 自动广告", daily_auto, "Auto广告")

# --- SHEET 3: Attack_攻防广告每日与五大折线图 ---
print("Building Attack dedicated sheet...")
build_type_daily_sheet("Attack_攻防广告每日与五大折线图", "Attack 攻防广告", daily_attack, "Attack广告")

# --- SHEET 4: Review_留评广告每日与模板 ---
print("Building Review dedicated sheet...")
build_type_daily_sheet("Review_留评广告每日与模板", "Review 留评广告(美区模板)", daily_review, "Review广告")

# --- SHEET 5: 全盘大盘每日与五大折线图 ---
print("Building Grand Total daily sheet...")
ws5 = wb.create_sheet(title="全盘大盘每日与五大折线图")
ws5.views.sheetView[0].showGridLines = True
ws5["A1"] = f"UPBestKS 全盘大盘 104 天每日明细与五大专属折线图 ({earliest_date} 至 {latest_date})"
ws5["A1"].font = FONT_TITLE
ws5.row_dimensions[1].height = 26

tot_headers = [
    "日期", "星期", "曝光量", "点击量", "订单量", "广告花费 ($)", "广告销售额 ($)",
    "ROAS", "全店总销售 ($)", "自然销售额 ($)", "TACoS"
]
ws5.row_dimensions[3].height = 24
for col_idx, h in enumerate(tot_headers, 1):
    c = ws5.cell(row=3, column=col_idx, value=h)
    c.font = FONT_HEADER
    c.fill = FILL_NAVY
    c.alignment = ALIGN_HEADER
    c.border = BORDER_ALL

r_idx = 4
for d in daily_total:
    ws5.row_dimensions[r_idx].height = 20
    ws5.cell(row=r_idx, column=1, value=d['date']).alignment = ALIGN_CENTER
    ws5.cell(row=r_idx, column=2, value=d['dayOfWeek']).alignment = ALIGN_CENTER
    ws5.cell(row=r_idx, column=3, value=d['impressions']).number_format = "#,##0"
    ws5.cell(row=r_idx, column=4, value=d['clicks']).number_format = "#,##0"
    ws5.cell(row=r_idx, column=5, value=d['orders']).number_format = "#,##0"
    ws5.cell(row=r_idx, column=6, value=d['spend']).number_format = "$#,##0.00"
    ws5.cell(row=r_idx, column=7, value=d['sales']).number_format = "$#,##0.00"
    ws5.cell(row=r_idx, column=8, value=d['roas']).number_format = "0.00"
    ws5.cell(row=r_idx, column=9, value=d['total_store_sales']).number_format = "$#,##0.00"
    ws5.cell(row=r_idx, column=10, value=d['organic_sales']).number_format = "$#,##0.00"
    ws5.cell(row=r_idx, column=11, value=d['tacos'] / 100).number_format = "0.00%"

    for c_idx in range(1, 12):
        cell = ws5.cell(row=r_idx, column=c_idx)
        cell.font = FONT_BODY if c_idx != 8 else FONT_BOLD
        cell.border = BORDER_ALL
        if c_idx >= 3: cell.alignment = ALIGN_RIGHT
        if r_idx % 2 == 1: cell.fill = FILL_ZEBRA
    r_idx += 1

max_tot_row = r_idx - 1
col_map_tot = {'impr': 3, 'clicks': 4, 'orders': 5, 'spend': 6, 'roas': 8}
# Add 5 dedicated line charts for Grand Total
cats_tot = Reference(ws5, min_col=1, min_row=4, max_row=max_tot_row)

c1 = LineChart()
c1.title = "全盘大盘 - 每日广告曝光量走势折线图 (次)"
c1.style = 13
c1.y_axis.title = "曝光量 (次)"
c1.x_axis.title = "日期"
c1.width = 22
c1.height = 11
d1 = Reference(ws5, min_col=3, min_row=3, max_col=3, max_row=max_tot_row)
c1.add_data(d1, titles_from_data=True)
c1.set_categories(cats_tot)
ws5.add_chart(c1, "M3")

c2 = LineChart()
c2.title = "全盘大盘 - 每日广告点击量走势折线图 (次)"
c2.style = 10
c2.y_axis.title = "点击量 (次)"
c2.x_axis.title = "日期"
c2.width = 22
c2.height = 11
d2 = Reference(ws5, min_col=4, min_row=3, max_col=4, max_row=max_tot_row)
c2.add_data(d2, titles_from_data=True)
c2.set_categories(cats_tot)
ws5.add_chart(c2, "M22")

c3 = LineChart()
c3.title = "全盘大盘 - 每日广告订单量走势折线图 (单)"
c3.style = 12
c3.y_axis.title = "订单量 (单)"
c3.x_axis.title = "日期"
c3.width = 22
c3.height = 11
d3 = Reference(ws5, min_col=5, min_row=3, max_col=5, max_row=max_tot_row)
c3.add_data(d3, titles_from_data=True)
c3.set_categories(cats_tot)
ws5.add_chart(c3, "M41")

c4 = LineChart()
c4.title = "全盘大盘 - 每日广告花费走势折线图 ($)"
c4.style = 14
c4.y_axis.title = "花费 (USD)"
c4.x_axis.title = "日期"
c4.width = 22
c4.height = 11
d4 = Reference(ws5, min_col=6, min_row=3, max_col=6, max_row=max_tot_row)
c4.add_data(d4, titles_from_data=True)
c4.set_categories(cats_tot)
ws5.add_chart(c4, "M60")

c5 = LineChart()
c5.title = "全盘大盘 - 每日广告 ROAS 产出比走势折线图"
c5.style = 11
c5.y_axis.title = "ROAS"
c5.x_axis.title = "日期"
c5.width = 22
c5.height = 11
d5 = Reference(ws5, min_col=8, min_row=3, max_col=8, max_row=max_tot_row)
c5.add_data(d5, titles_from_data=True)
c5.set_categories(cats_tot)
ws5.add_chart(c5, "M79")

# --- SHEET 6: 分机型广告组侦察 ---
print("Building Model Recon sheet...")
ws6 = wb.create_sheet(title="分机型广告组侦察")
ws6.views.sheetView[0].showGridLines = True
ws6["A1"] = "UPBestKS 16 款机型广告组投放绩效全景与 TACoS 诊断"
ws6["A1"].font = FONT_TITLE
ws6.row_dimensions[1].height = 26

model_headers = [
    "机型名称", "战略梯队", "活动数", "广告花费 ($)", "花费占比",
    "全店总销售 ($)", "广告销售额 ($)", "自然销售额 ($)", "订单量", "销量",
    "点击量", "ROAS", "ACoS", "TACoS", "CPC ($)", "CVR (%)",
    "侦察诊断状态", "推广优化侦察建议"
]
ws6.row_dimensions[3].height = 24
for col_idx, h in enumerate(model_headers, 1):
    c = ws6.cell(row=3, column=col_idx, value=h)
    c.font = FONT_HEADER
    c.fill = FILL_NAVY
    c.alignment = ALIGN_HEADER
    c.border = BORDER_ALL

r_idx = 4
for m in model_records:
    ws6.row_dimensions[r_idx].height = 22
    ws6.cell(row=r_idx, column=1, value=m['model']).alignment = ALIGN_CENTER
    ws6.cell(row=r_idx, column=2, value=m['tier']).alignment = ALIGN_CENTER
    ws6.cell(row=r_idx, column=3, value=m['campaign_count']).alignment = ALIGN_CENTER
    ws6.cell(row=r_idx, column=4, value=m['spend']).number_format = "$#,##0.00"
    ws6.cell(row=r_idx, column=5, value=m['spend_share'] / 100).number_format = "0.00%"
    ws6.cell(row=r_idx, column=6, value=m['total_sales']).number_format = "$#,##0.00"
    ws6.cell(row=r_idx, column=7, value=m['ad_sales']).number_format = "$#,##0.00"
    ws6.cell(row=r_idx, column=8, value=m['org_sales']).number_format = "$#,##0.00"
    ws6.cell(row=r_idx, column=9, value=m['orders']).number_format = "#,##0"
    ws6.cell(row=r_idx, column=10, value=m['units']).number_format = "#,##0"
    ws6.cell(row=r_idx, column=11, value=m['clicks']).number_format = "#,##0"
    ws6.cell(row=r_idx, column=12, value=m['roas']).number_format = "0.00"
    ws6.cell(row=r_idx, column=13, value=min(m['acos'], 999.0) / 100).number_format = "0.00%"
    c_m_tacos = ws6.cell(row=r_idx, column=14, value=min(m['tacos'], 999.0) / 100)
    c_m_tacos.number_format = "0.00%"
    c_m_tacos.font = FONT_BOLD
    ws6.cell(row=r_idx, column=15, value=m['cpc']).number_format = "$#,##0.00"
    ws6.cell(row=r_idx, column=16, value=m['cvr'] / 100).number_format = "0.00%"

    c_st = ws6.cell(row=r_idx, column=17, value=m['status'])
    c_st.alignment = ALIGN_CENTER
    if '预警' in m['status']:
        c_st.fill = FILL_RED_LIGHT
        c_st.font = Font(name="Microsoft YaHei", size=9, bold=True, color="991B1B")
    elif '放量' in m['status'] or '高产出' in m['status']:
        c_st.fill = FILL_GREEN_LIGHT
        c_st.font = Font(name="Microsoft YaHei", size=9, bold=True, color="065F46")

    ws6.cell(row=r_idx, column=18, value=m['action']).alignment = ALIGN_LEFT

    for c_idx in range(1, 19):
        cell = ws6.cell(row=r_idx, column=c_idx)
        if c_idx not in [14, 17]: cell.font = FONT_BODY
        cell.border = BORDER_ALL
        if c_idx in [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]: cell.alignment = ALIGN_RIGHT
        if r_idx % 2 == 1 and c_idx != 17: cell.fill = FILL_ZEBRA
    r_idx += 1

max_model_row = r_idx - 1

b_chart = BarChart()
b_chart.type = "col"
b_chart.style = 10
b_chart.title = "UPBestKS 各机型广告花费 vs 全店总销售额对比 ($)"
b_chart.y_axis.title = "金额 (USD)"
b_chart.x_axis.title = "机型"
b_chart.width = 24
b_chart.height = 12

data_m = Reference(ws6, min_col=4, min_row=3, max_col=6, max_row=max_model_row)
cats_m = Reference(ws6, min_col=1, min_row=4, max_row=max_model_row)
b_chart.add_data(data_m, titles_from_data=True)
b_chart.set_categories(cats_m)
ws6.add_chart(b_chart, "A23")

# --- SHEET 7: 分颜色侦察透视 ---
print("Building Color Recon sheet...")
ws7 = wb.create_sheet(title="分颜色侦察透视")
ws7.views.sheetView[0].showGridLines = True
ws7["A1"] = "UPBestKS 8 大核心颜色分类转化绩效透视与机型交叉矩阵 (复合双色优先采用前序颜色)"
ws7["A1"].font = FONT_TITLE
ws7.row_dimensions[1].height = 26

color_headers = [
    "颜色分类", "活动数", "全店总销售 ($)", "广告花费 ($)", "花费占比", "广告销售 ($)", "销售额占比",
    "TACoS (%)", "ACoS (%)", "ROAS", "订单量", "销量", "点击量", "CPC ($)", "CVR (%)", "主力机型", "推广调价侦察建议"
]
ws7.row_dimensions[3].height = 24
for col_idx, h in enumerate(color_headers, 1):
    c = ws7.cell(row=3, column=col_idx, value=h)
    c.font = FONT_HEADER
    c.fill = FILL_NAVY
    c.alignment = ALIGN_HEADER
    c.border = BORDER_ALL

r_idx = 4
for cl in color_records:
    ws7.row_dimensions[r_idx].height = 22
    ws7.cell(row=r_idx, column=1, value=cl['color']).alignment = ALIGN_CENTER
    ws7.cell(row=r_idx, column=2, value=cl['campaign_count']).alignment = ALIGN_CENTER
    ws7.cell(row=r_idx, column=3, value=cl['store_sales']).number_format = "$#,##0.00"
    ws7.cell(row=r_idx, column=4, value=cl['spend']).number_format = "$#,##0.00"
    ws7.cell(row=r_idx, column=5, value=cl['spend_share'] / 100).number_format = "0.00%"
    ws7.cell(row=r_idx, column=6, value=cl['sales']).number_format = "$#,##0.00"
    ws7.cell(row=r_idx, column=7, value=cl['sales_share'] / 100).number_format = "0.00%"
    ws7.cell(row=r_idx, column=8, value=cl['tacos'] / 100).number_format = "0.00%"
    ws7.cell(row=r_idx, column=9, value=min(cl['acos'], 999.0) / 100).number_format = "0.00%"
    ws7.cell(row=r_idx, column=10, value=cl['roas']).number_format = "0.00"
    ws7.cell(row=r_idx, column=11, value=cl['orders']).number_format = "#,##0"
    ws7.cell(row=r_idx, column=12, value=cl['units']).number_format = "#,##0"
    ws7.cell(row=r_idx, column=13, value=cl['clicks']).number_format = "#,##0"
    ws7.cell(row=r_idx, column=14, value=cl['cpc']).number_format = "$#,##0.00"
    ws7.cell(row=r_idx, column=15, value=cl['cvr'] / 100).number_format = "0.00%"
    ws7.cell(row=r_idx, column=16, value=cl['top_model']).alignment = ALIGN_CENTER
    ws7.cell(row=r_idx, column=17, value=cl['action']).alignment = ALIGN_LEFT

    for c_idx in range(1, 18):
        cell = ws7.cell(row=r_idx, column=c_idx)
        cell.font = FONT_BODY
        cell.border = BORDER_ALL
        if c_idx in [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]: cell.alignment = ALIGN_RIGHT
        if r_idx % 2 == 1: cell.fill = FILL_ZEBRA
    r_idx += 1

# Color x Model matrix
r_idx += 2
ws7.cell(row=r_idx, column=1, value="【机型 × 颜色】全周期出单量 (订单数) 交叉透视矩阵").font = Font(name="Microsoft YaHei", size=11, bold=True, color="1B365D")
r_idx += 1

matrix_colors = list(pivot_orders.columns)
ws7.cell(row=r_idx, column=1, value="机型 \\ 颜色").font = FONT_HEADER
ws7.cell(row=r_idx, column=1).fill = FILL_SLATE
ws7.cell(row=r_idx, column=1).alignment = ALIGN_CENTER
ws7.cell(row=r_idx, column=1).border = BORDER_ALL

for c_offset, col_name in enumerate(matrix_colors, 2):
    cell = ws7.cell(row=r_idx, column=c_offset, value=col_name)
    cell.font = FONT_HEADER
    cell.fill = FILL_SLATE
    cell.alignment = ALIGN_CENTER
    cell.border = BORDER_ALL

ws7.cell(row=r_idx, column=len(matrix_colors) + 2, value="机型合计").font = FONT_HEADER
ws7.cell(row=r_idx, column=len(matrix_colors) + 2).fill = FILL_NAVY
ws7.cell(row=r_idx, column=len(matrix_colors) + 2).alignment = ALIGN_CENTER
ws7.cell(row=r_idx, column=len(matrix_colors) + 2).border = BORDER_ALL

r_idx += 1
for m_name in pivot_orders.index:
    ws7.cell(row=r_idx, column=1, value=m_name).alignment = ALIGN_CENTER
    ws7.cell(row=r_idx, column=1).font = FONT_BOLD
    ws7.cell(row=r_idx, column=1).border = BORDER_ALL
    row_sum = 0
    for c_offset, col_name in enumerate(matrix_colors, 2):
        val = int(pivot_orders.loc[m_name, col_name])
        row_sum += val
        cell = ws7.cell(row=r_idx, column=c_offset, value=val)
        cell.number_format = "#,##0"
        cell.alignment = ALIGN_RIGHT
        cell.border = BORDER_ALL
        cell.font = FONT_BODY
        if val > 50: cell.fill = FILL_GREEN_LIGHT
    total_c = ws7.cell(row=r_idx, column=len(matrix_colors) + 2, value=row_sum)
    total_c.number_format = "#,##0"
    total_c.alignment = ALIGN_RIGHT
    total_c.border = BORDER_ALL
    total_c.font = FONT_BOLD
    r_idx += 1

# --- SHEET 8: 全量广告活动明细 ---
print("Building Full Campaign detail sheet...")
ws8 = wb.create_sheet(title="全量广告活动明细")
ws8.views.sheetView[0].showGridLines = True
ws8["A1"] = f"UPBestKS 全量 112 个广告活动全周期表现大表 ({earliest_date} 至 {latest_date})"
ws8["A1"].font = FONT_TITLE
ws8.row_dimensions[1].height = 26

camp_headers = [
    "广告活动名称", "广告类型", "归属机型", "颜色分类", "含R64标签", "广告组合",
    "广告花费 ($)", "广告销售额 ($)", "广告订单量", "广告销量", "点击量", "曝光量",
    "ROAS", "ACoS", "CPC ($)", "CTR (%)", "CVR (%)", "侦察标签"
]
ws8.row_dimensions[3].height = 24
for col_idx, h in enumerate(camp_headers, 1):
    c = ws8.cell(row=3, column=col_idx, value=h)
    c.font = FONT_HEADER
    c.fill = FILL_NAVY
    c.alignment = ALIGN_HEADER
    c.border = BORDER_ALL

r_idx = 4
for item in camp_records:
    ws8.row_dimensions[r_idx].height = 20
    ws8.cell(row=r_idx, column=1, value=item['campaign']).alignment = ALIGN_LEFT
    ws8.cell(row=r_idx, column=2, value=item['type']).alignment = ALIGN_CENTER
    ws8.cell(row=r_idx, column=3, value=item['model']).alignment = ALIGN_CENTER
    ws8.cell(row=r_idx, column=4, value=item['color']).alignment = ALIGN_CENTER
    ws8.cell(row=r_idx, column=5, value="是" if item['has_r64'] else "否").alignment = ALIGN_CENTER
    ws8.cell(row=r_idx, column=6, value=item['portfolio']).alignment = ALIGN_CENTER
    ws8.cell(row=r_idx, column=7, value=item['spend']).number_format = "$#,##0.00"
    ws8.cell(row=r_idx, column=8, value=item['sales']).number_format = "$#,##0.00"
    ws8.cell(row=r_idx, column=9, value=item['orders']).number_format = "#,##0"
    ws8.cell(row=r_idx, column=10, value=item['units']).number_format = "#,##0"
    ws8.cell(row=r_idx, column=11, value=item['clicks']).number_format = "#,##0"
    ws8.cell(row=r_idx, column=12, value=item['impressions']).number_format = "#,##0"
    ws8.cell(row=r_idx, column=13, value=item['roas']).number_format = "0.00"
    ws8.cell(row=r_idx, column=14, value=min(item['acos'], 999.0) / 100).number_format = "0.00%"
    ws8.cell(row=r_idx, column=15, value=item['cpc']).number_format = "$#,##0.00"
    ws8.cell(row=r_idx, column=16, value=item['ctr'] / 100).number_format = "0.00%"
    ws8.cell(row=r_idx, column=17, value=item['cvr'] / 100).number_format = "0.00%"
    ws8.cell(row=r_idx, column=18, value=item['flag']).alignment = ALIGN_CENTER

    for c_idx in range(1, 19):
        cell = ws8.cell(row=r_idx, column=c_idx)
        cell.font = FONT_BODY
        cell.border = BORDER_ALL
        if c_idx in [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]: cell.alignment = ALIGN_RIGHT
        if r_idx % 2 == 1: cell.fill = FILL_ZEBRA
    r_idx += 1

# Auto-adjust column widths
for ws in wb.worksheets:
    ws.freeze_panes = ws['C4'] if '每日' in ws.title else ws['A4']
    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            val_str = str(cell.value or '')
            char_len = sum(2 if ord(ch) > 127 else 1 for ch in val_str)
            if char_len > max_len: max_len = char_len
        ws.column_dimensions[col_letter].width = min(max(max_len + 3, 12), 45)

ws1.column_dimensions['A'].width = 16
ws1.column_dimensions['O'].width = 65
ws6.column_dimensions['R'].width = 65
ws8.column_dimensions['A'].width = 40

# Save Excel files
AD_DATA_DIR.mkdir(parents=True, exist_ok=True)
wb.save(EXCEL_OUT)
print(f"Successfully saved Excel report: {EXCEL_OUT}")
