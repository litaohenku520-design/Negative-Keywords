# -*- coding: utf-8 -*-
"""Amazon 竞品监控引擎：支持实时页面采集、快照比对、L1/L2/L3 告警分级与按店铺持久化。"""
from __future__ import annotations

import gzip
import html as html_lib
import json
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from config import get_store_config_dir

MARKETPLACE_DOMAINS = {
    'US': 'www.amazon.com',
    'CA': 'www.amazon.ca',
    'UK': 'www.amazon.co.uk',
    'DE': 'www.amazon.de',
    'FR': 'www.amazon.fr',
    'IT': 'www.amazon.it',
    'ES': 'www.amazon.es',
    'JP': 'www.amazon.co.jp',
}

DEFAULT_SETTINGS = {
    'l1_price_pct': 10.0,
    'l2_price_pct': 5.0,
    'l2_bsr_pct': 20.0,
    'l2_rating_drop': 0.1,
    'monitor_buybox': True,
    'monitor_stock': True,
    'monitor_badge': True,
    'monitor_coupon': True,
    'monitor_list_price': True,
}


def _now_str() -> str:
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def _monitor_file_path() -> str:
    return os.path.join(get_store_config_dir(), 'competitor_monitor.json')


def _default_state() -> Dict[str, Any]:
    return {
        'items': [],
        'events': [],
        'runs': [],
        'settings': dict(DEFAULT_SETTINGS),
    }


def load_monitor_state() -> Dict[str, Any]:
    path = _monitor_file_path()
    if os.path.isfile(path):
        try:
            with open(path, 'r', encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, dict):
                state = _default_state()
                state['items'] = data.get('items') if isinstance(data.get('items'), list) else []
                state['events'] = data.get('events') if isinstance(data.get('events'), list) else []
                state['runs'] = data.get('runs') if isinstance(data.get('runs'), list) else []
                settings = dict(DEFAULT_SETTINGS)
                if isinstance(data.get('settings'), dict):
                    settings.update(data['settings'])
                state['settings'] = settings
                return state
        except Exception:
            pass
    return _default_state()


def save_monitor_state(state: Dict[str, Any]) -> Dict[str, Any]:
    path = _monitor_file_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # 限制日志长度防止文件无限膨胀
    state['events'] = (state.get('events') or [])[:1500]
    state['runs'] = (state.get('runs') or [])[:300]
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(state, f, ensure_ascii=False, indent=2)
    return state


def _parse_number(text: str) -> Optional[float]:
    if not text:
        return None
    cleaned = re.sub(r'[^\d.,]', '', text).replace(',', '.')
    # 处理千分位如 1.234,56 或 1,234.56：若多个点，保留最后一个作小数点
    parts = cleaned.split('.')
    if len(parts) > 2:
        cleaned = ''.join(parts[:-1]) + '.' + parts[-1]
    try:
        return float(cleaned)
    except ValueError:
        return None


def _parse_int(text: str) -> Optional[int]:
    if not text:
        return None
    digits = re.sub(r'[^\d]', '', text)
    return int(digits) if digits else None


def parse_amazon_dp_html(raw_html: str, asin: str, marketplace: str = 'US') -> Dict[str, Any]:
    """从 Amazon 商品详情页 HTML 中提取价格、划线价、优惠券、库存、BuyBox、评分、评论、BSR 与徽标。"""
    low = raw_html.lower()
    if 'validatecaptcha' in low or 'type the characters you see in this image' in low or 'sorry, we just need to make sure you' in low:
        raise RuntimeError('触发亚马逊人机验证（CAPTCHA），请稍后重试或改用快照导入')

    def _clean_text(s: str) -> str:
        s = re.sub(r'<[^>]+>', ' ', s)
        s = html_lib.unescape(s)
        return re.sub(r'\s+', ' ', s).strip()

    # 标题
    title = ''
    m_title = re.search(r'<span[^>]*id=["\']productTitle["\'][^>]*>(.*?)</span>', raw_html, re.S | re.I)
    if m_title:
        title = _clean_text(m_title.group(1))

    # 现价
    price: Optional[float] = None
    for pat in [
        r'id=["\']corePrice_feature_div["\'][\s\S]{0,1500}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
        r'id=["\']apex_desktop["\'][\s\S]{0,2000}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
        r'class=["\']a-price[^"\']*priceToPay[^"\']*["\'][\s\S]{0,400}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
        r'class=["\']a-price["\'][\s\S]{0,200}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
    ]:
        m_p = re.search(pat, raw_html, re.I)
        if m_p:
            price = _parse_number(m_p.group(1))
            if price is not None:
                break

    # 划线价 (List Price / Was Price)
    list_price: Optional[float] = None
    for pat in [
        r'basisPrice[\s\S]{0,600}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
        r'data-a-strike=["\']true["\'][^>]*>[\s\S]{0,200}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
        r'List Price:[\s\S]{0,200}?class=["\']a-offscreen["\'][^>]*>([^<]+)<',
    ]:
        m_lp = re.search(pat, raw_html, re.I)
        if m_lp:
            lp = _parse_number(m_lp.group(1))
            if lp is not None and (price is None or lp > price):
                list_price = lp
                break

    # 优惠券 (Coupon)
    coupon = ''
    for pat in [
        r'id=["\']couponText[^"\']*["\'][^>]*>(.*?)</span>',
        r'id=["\']couponBadgeRegularVpc["\'][^>]*>(.*?)</label>',
        r'class=["\'][^"\']*promoPriceBlockMessage[^"\']*["\'][^>]*>(.*?)</div>',
        r'(Apply\s+\d+%\s+coupon|Save\s+[\$€£]?\d+(?:\.\d+)?%?\s+with\s+coupon|\d+%\s+Rabattgutschein)',
    ]:
        m_cp = re.search(pat, raw_html, re.S | re.I)
        if m_cp:
            txt = _clean_text(m_cp.group(1))
            if txt and len(txt) <= 80:
                coupon = txt
                break

    # 库存状态
    in_stock = '未知'
    m_avail = re.search(r'<div[^>]*id=["\']availability["\'][^>]*>(.*?)</div>', raw_html, re.S | re.I)
    if m_avail:
        avail_txt = _clean_text(m_avail.group(1))
        avail_low = avail_txt.lower()
        if any(k in avail_low for k in ('currently unavailable', 'out of stock', 'derzeit nicht verfügbar')):
            in_stock = '缺货'
        elif 'left in stock' in avail_low or 'nur noch' in avail_low:
            in_stock = avail_txt[:36]
        elif any(k in avail_low for k in ('in stock', 'auf lager', 'en stock')):
            in_stock = '有货'
        elif avail_txt:
            in_stock = avail_txt[:36]

    # BuyBox 归属
    buybox_seller = ''
    m_bb = re.search(r'id=["\']sellerProfileTriggerId["\'][^>]*>(.*?)</a>', raw_html, re.S | re.I)
    if not m_bb:
        m_bb = re.search(r'id=["\']merchant-info["\'][^>]*>(.*?)</div>', raw_html, re.S | re.I)
    if not m_bb:
        m_bb = re.search(r'Sold by[\s\S]{0,120}?<a[^>]*>(.*?)</a>', raw_html, re.S | re.I)
    if m_bb:
        buybox_seller = _clean_text(m_bb.group(1))[:60]

    # 评分 & 评论数
    rating: Optional[float] = None
    m_rat = re.search(r'id=["\']acrPopover["\'][^>]*title=["\']([^"\']+)["\']', raw_html, re.I)
    if m_rat:
        m_rnum = re.search(r'(\d+[.,]\d+)', m_rat.group(1))
        if m_rnum:
            rating = _parse_number(m_rnum.group(1))

    reviews: Optional[int] = None
    m_rev = re.search(r'id=["\']acrCustomerReviewText["\'][^>]*>(.*?)</span>', raw_html, re.S | re.I)
    if m_rev:
        reviews = _parse_int(_clean_text(m_rev.group(1)))

    # 月销下限
    monthly_bought = ''
    m_mb = re.search(r'id=["\']social-proofing-faceout-title-tk_bought["\'][^>]*>(.*?)</(?:div|span)>', raw_html, re.S | re.I)
    if m_mb:
        monthly_bought = _clean_text(m_mb.group(1))[:40]

    # 黑标 (Amazon's Choice / Best Seller)
    badges: List[str] = []
    if re.search(r"Amazon['’]s\s+Choice", raw_html, re.I):
        badges.append("Amazon's Choice")
    if re.search(r'#1\s+Best\s+Seller|p13n-best-seller-badge', raw_html, re.I):
        badges.append('Best Seller')

    # BSR 排名
    bsr_main: Optional[int] = None
    bsr_main_cat = ''
    bsr_sub: Optional[int] = None
    bsr_sub_cat = ''
    bsr_matches = re.findall(r'#([\d,]+)\s+in\s+([^<(]{2,50})', _clean_text(raw_html))
    if bsr_matches:
        bsr_main = _parse_int(bsr_matches[0][0])
        bsr_main_cat = bsr_matches[0][1].strip()
        if len(bsr_matches) > 1:
            bsr_sub = _parse_int(bsr_matches[1][0])
            bsr_sub_cat = bsr_matches[1][1].strip()

    return {
        'asin': asin.upper(),
        'marketplace': marketplace.upper(),
        'title': title or asin.upper(),
        'price': price,
        'list_price': list_price,
        'coupon': coupon,
        'in_stock': in_stock,
        'buybox_seller': buybox_seller,
        'rating': rating,
        'reviews': reviews,
        'monthly_bought': monthly_bought,
        'badges': badges,
        'bsr_main': bsr_main,
        'bsr_main_cat': bsr_main_cat,
        'bsr_sub': bsr_sub,
        'bsr_sub_cat': bsr_sub_cat,
        'captured_at': _now_str(),
    }


def fetch_amazon_dp(asin: str, marketplace: str = 'US', timeout: int = 18) -> Dict[str, Any]:
    asin_clean = re.sub(r'[^A-Z0-9]', '', str(asin or '').upper())
    if not re.fullmatch(r'B0[A-Z0-9]{8}|[A-Z0-9]{10}', asin_clean):
        raise ValueError(f'无效的 ASIN: {asin}')
    mp = str(marketplace or 'US').upper()
    domain = MARKETPLACE_DOMAINS.get(mp, 'www.amazon.com')
    url = f'https://{domain}/dp/{asin_clean}?th=1&psc=1'
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9' if mp == 'US' else 'de-DE,de;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip',
    }
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_bytes = resp.read()
            if resp.headers.get('Content-Encoding') == 'gzip':
                raw_bytes = gzip.decompress(raw_bytes)
            html_str = raw_bytes.decode('utf-8', errors='replace')
            return parse_amazon_dp_html(html_str, asin_clean, mp)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'HTTP {e.code} 请求亚马逊详情页受阻') from e


def _make_event(asin: str, title: str, level: str, field: str, detail: str, source: str, now: str) -> Dict[str, Any]:
    return {
        'id': f'{int(time.time() * 1000)}_{asin}_{field}',
        'time': now,
        'asin': asin,
        'title': title,
        'level': level,
        'field': field,
        'detail': detail,
        'source': source,
        'status': '未确认' if level in ('L1', 'L2') else '已记录',
    }


def apply_snapshot_to_state(state: Dict[str, Any], snap: Dict[str, Any], source: str = '实时采集') -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    settings = state.get('settings') or DEFAULT_SETTINGS
    asin = str(snap.get('asin') or '').upper()
    now = snap.get('captured_at') or _now_str()
    items = state.setdefault('items', [])
    item = next((x for x in items if str(x.get('asin') or '').upper() == asin), None)
    if item is None:
        item = {
            'asin': asin,
            'marketplace': snap.get('marketplace', 'US'),
            'title': snap.get('title') or asin,
            'note': '',
            'status': '监控中',
            'history': [],
        }
        items.insert(0, item)

    prev = item.get('latest') or {}
    new_events: List[Dict[str, Any]] = []
    title = snap.get('title') or item.get('title') or asin
    if snap.get('title') and snap['title'] != asin:
        item['title'] = snap['title']

    if prev:
        # 1. 价格变动
        p_old, p_new = prev.get('price'), snap.get('price')
        if p_old is not None and p_new is not None and p_old > 0 and abs(p_new - p_old) >= 0.01:
            pct = (p_new - p_old) / p_old * 100
            l1_pct = float(settings.get('l1_price_pct', 10.0))
            l2_pct = float(settings.get('l2_price_pct', 5.0))
            lvl = 'L1' if abs(pct) >= l1_pct else ('L2' if abs(pct) >= l2_pct else 'L3')
            new_events.append(_make_event(asin, title, lvl, '价格', f'${p_old:.2f} → ${p_new:.2f} ({pct:+.1f}%)', source, now))

        # 2. 划线价变动
        if settings.get('monitor_list_price', True):
            lp_old, lp_new = prev.get('list_price'), snap.get('list_price')
            if lp_old != lp_new:
                old_s = f'${lp_old:.2f}' if lp_old else '无划线价'
                new_s = f'${lp_new:.2f}' if lp_new else '无划线价'
                new_events.append(_make_event(asin, title, 'L2', '划线价', f'{old_s} → {new_s}', source, now))

        # 3. 优惠券变动
        if settings.get('monitor_coupon', True):
            c_old, c_new = str(prev.get('coupon') or ''), str(snap.get('coupon') or '')
            if c_old != c_new:
                new_events.append(_make_event(asin, title, 'L2', '优惠券', f'{c_old or "无"} → {c_new or "无"}', source, now))

        # 4. 库存翻转
        if settings.get('monitor_stock', True):
            s_old, s_new = str(prev.get('in_stock') or ''), str(snap.get('in_stock') or '')
            if s_old and s_new and s_old != s_new and (s_old == '缺货' or s_new == '缺货'):
                new_events.append(_make_event(asin, title, 'L1', '库存状态', f'{s_old} → {s_new}', source, now))

        # 5. BuyBox 归属
        if settings.get('monitor_buybox', True):
            b_old, b_new = str(prev.get('buybox_seller') or ''), str(snap.get('buybox_seller') or '')
            if b_old and b_new and b_old != b_new:
                new_events.append(_make_event(asin, title, 'L1', 'BuyBox 归属', f'{b_old} → {b_new}', source, now))

        # 6. 黑标得失
        if settings.get('monitor_badge', True):
            bg_old = set(prev.get('badges') or [])
            bg_new = set(snap.get('badges') or [])
            if bg_old != bg_new:
                added = bg_new - bg_old
                lost = bg_old - bg_new
                parts = []
                if added:
                    parts.append('获得 ' + ', '.join(sorted(added)))
                if lost:
                    parts.append('失去 ' + ', '.join(sorted(lost)))
                new_events.append(_make_event(asin, title, 'L1', '黑标状态', '；'.join(parts), source, now))

        # 7. 评分 / 评论 / BSR
        r_old, r_new = prev.get('rating'), snap.get('rating')
        if r_old is not None and r_new is not None and (r_old - r_new) >= float(settings.get('l2_rating_drop', 0.1)):
            new_events.append(_make_event(asin, title, 'L2', '评分', f'{r_old:.1f} → {r_new:.1f}', source, now))

        rev_old, rev_new = prev.get('reviews'), snap.get('reviews')
        if rev_old is not None and rev_new is not None and rev_new != rev_old:
            new_events.append(_make_event(asin, title, 'L3', '评论数', f'{rev_old:,} → {rev_new:,} ({rev_new - rev_old:+d})', source, now))

        bsr_old, bsr_new = prev.get('bsr_main'), snap.get('bsr_main')
        if bsr_old and bsr_new and bsr_old > 0 and bsr_new != bsr_old:
            pct = (bsr_new - bsr_old) / bsr_old * 100
            lvl = 'L2' if abs(pct) >= float(settings.get('l2_bsr_pct', 20.0)) else 'L3'
            new_events.append(_make_event(asin, title, lvl, 'BSR 排名', f'#{bsr_old:,} → #{bsr_new:,} ({pct:+.1f}%)', source, now))

    item['latest'] = snap
    item['status'] = '监控中'
    item['last_error'] = ''
    history = item.setdefault('history', [])
    history.append({
        'time': now,
        'price': snap.get('price'),
        'list_price': snap.get('list_price'),
        'coupon': snap.get('coupon', ''),
        'bsr_main': snap.get('bsr_main'),
        'rating': snap.get('rating'),
        'reviews': snap.get('reviews'),
        'in_stock': snap.get('in_stock', ''),
        'has_l1': any(e['level'] == 'L1' for e in new_events),
    })
    item['history'] = history[-180:]

    if new_events:
        state['events'] = new_events + (state.get('events') or [])
    return item, new_events
