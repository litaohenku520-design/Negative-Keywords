"""Focused regressions for report detection, IDs and store isolated imports."""

import csv
import sqlite3
import tempfile
import unittest
from pathlib import Path

import openpyxl

from core.schema import ensure_additive_schema
from shell.data_core.report_ingest import DDL, detect, import_report, text_id
from shell.data_core.overview import get_overview
from shell.data_core.inbox_watch import InboxWatcher


class ReportIngestTests(unittest.TestCase):
    def test_sales_sheet_measures_are_recognized_separately(self):
        header = [["MSKU", "ASIN", "SKU", "FBA可售", "2026-11-25"]]
        self.assertEqual(detect(header, "销量")["kind"], "sales_daily")
        self.assertEqual(detect(header, "销售额")["kind"], "sales_amount")
        self.assertEqual(detect(header, "订单量")["kind"], "sales_orders")
        self.assertIsNone(detect(header, "库存汇总")["kind"])

    def test_three_sales_sheets_keep_their_measures_and_dates(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            file = root / "saihu.xlsx"
            book = openpyxl.Workbook()
            for index, (name, amounts) in enumerate((("销量", (2, 3)), ("销售额", (20.5, 30.25)),
                                                      ("订单量", (1, 2)))):
                sheet = book.active if index == 0 else book.create_sheet()
                sheet.title = name
                sheet.append(["MSKU", "ASIN", "SKU", "2026-11-29", "2026-11-30"])
                sheet.append(["MSKU-A", "B012345678", "SKU-A", *amounts])
            book.save(file)
            data = import_report(file, "SHOP", root / "stores")
            self.assertEqual([item["kind"] for item in data["sheets"]],
                             ["sales_daily", "sales_amount", "sales_orders"])
            overview = get_overview("SHOP", root / "stores")["sales"]
            self.assertEqual((overview["units7d"], overview["amount7d"], overview["orders7d"]),
                             (5, 50.75, 3))
            self.assertEqual((overview["lastDate"], overview["amountLastDate"], overview["ordersLastDate"]),
                             ("2026-11-30", "2026-11-30", "2026-11-30"))

    def test_existing_sales_rows_survive_additive_migration(self):
        db = sqlite3.connect(":memory:")
        try:
            db.executescript(DDL)
            db.execute("INSERT INTO fact_sales_daily VALUES(?,?,?,?,?,?,?,?,?,?)",
                       (1, 2, "2026-11-30", "US", "SHOP", "B012345678", "", "MSKU-A", "SKU-A", 4))
            ensure_additive_schema(db)
            ensure_additive_schema(db)
            self.assertEqual(db.execute("SELECT units,sales_amount,orders FROM fact_sales_daily").fetchone(),
                             (4, None, None))
        finally:
            db.close()

    def test_long_numeric_id_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "15 digits"):
            text_id(12345678901234567)
        self.assertEqual(text_id("12345678901234567"), "12345678901234567")

    def test_inbox_waits_for_stable_file_and_imports_only_once(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            inbox = root / "inbox"
            inbox.mkdir()
            report = inbox / "fba.csv"
            report.write_text("sku,asin,afn-fulfillable-quantity\nSKU-A,B012345678,4\n", encoding="utf-8")
            watcher = InboxWatcher("UPBestKS", inbox, root / "stores", min_age_seconds=0)
            self.assertEqual(watcher.scan(), [])
            imported = watcher.scan()
            self.assertEqual(imported[0]["imported_rows"], 1)
            self.assertEqual(watcher.scan(), [])

    def test_ad_campaigns_remain_separate_and_retries_are_idempotent(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            report = root / "ads.csv"
            with report.open("w", newline="", encoding="utf-8-sig") as stream:
                writer = csv.writer(stream)
                writer.writerow(["开始日期", "广告组合名称", "广告活动名称", "广告组名称", "广告SKU", "广告ASIN", "展示量", "花费"])
                writer.writerow(["2026-11-30", "组合 A", "活动 A", "组 A", "SKU-1", "B012345678", 100, 12])
                writer.writerow(["2026-11-30", "组合 B", "活动 B", "组 B", "SKU-1", "B012345678", 90, 10])
            data_root = root / "stores"
            first = import_report(report, "UPBestKS", data_root)
            self.assertEqual(first["imported_rows"], 2)
            self.assertEqual(import_report(report, "UPBestKS", data_root)["imported_rows"], 0)
            self.assertEqual(import_report(report, "SUANDUCK", data_root)["imported_rows"], 2)
            db = sqlite3.connect(data_root / "UPBestKS" / "analytics.db")
            try:
                campaigns = db.execute("SELECT portfolio,campaign,ad_group FROM fact_ad_products ORDER BY source_row").fetchall()
                self.assertEqual(campaigns, [("组合 A", "活动 A", "组 A"), ("组合 B", "活动 B", "组 B")])
            finally:
                db.close()
            overview = get_overview("UPBestKS", data_root)
            self.assertTrue(overview["available"])
            self.assertEqual(overview["ads"]["lines"], 2)
            self.assertEqual(overview["ads"]["spend"], 22)
            self.assertFalse(get_overview("OTHER", data_root)["available"])

    def test_placement_and_campaign_exports_are_recognized_without_collapsing_rows(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            placement = root / "placements.csv"
            with placement.open("w", newline="", encoding="utf-8-sig") as stream:
                writer = csv.writer(stream)
                writer.writerow(["开始日期", "结束日期", "广告组合名称", "广告活动名称", "国家/地区", "放置",
                                 "展示量", "点击量", "花费", "7天总销售额", "7天总订单数(#)"])
                writer.writerow(["2026-11-01", "2026-11-30", "组合 A", "活动 A", "美国", "商品页面", 100, 2, 3, 10, 1])
                writer.writerow(["2026-11-01", "2026-11-30", "组合 B", "活动 B", "美国", "商品页面", 90, 1, 2, 5, 1])
            campaigns = root / "campaigns.csv"
            with campaigns.open("w", newline="", encoding="utf-8-sig") as stream:
                writer = csv.writer(stream)
                writer.writerow(["广告活动名称", "广告活动编号", "国家/地区", "广告组合名称", "状态",
                                 "广告活动预算金额", "广告活动竞价方案"])
                writer.writerow(["活动 A", "A012345678901", "美国", "组合 A", "已启用", "US$150.00", "动态竞价"])
            db_root = root / "stores"
            self.assertEqual(import_report(placement, "SHOP", db_root)["imported_rows"], 2)
            self.assertEqual(import_report(campaigns, "SHOP", db_root)["imported_rows"], 1)
            self.assertEqual(import_report(placement, "SHOP", db_root)["imported_rows"], 0)
            db = sqlite3.connect(db_root / "SHOP" / "analytics.db")
            try:
                self.assertEqual(db.execute("SELECT portfolio,campaign,placement FROM fact_placement ORDER BY source_row").fetchall(),
                                 [("组合 A", "活动 A", "商品页面"), ("组合 B", "活动 B", "商品页面")])
                self.assertEqual(db.execute("SELECT campaign_id,daily_budget FROM fact_campaign_metadata").fetchone(),
                                 ("A012345678901", 150))
                self.assertEqual(db.execute("SELECT COUNT(*) FROM sync_jobs WHERE status='success'").fetchone()[0], 3)
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
