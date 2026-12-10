from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from shell.data_core.connectors import CanonicalBatch, write_batch
from shell.data_core.erp_linkage import get_profit_summary, get_stock_ad_linkage, record_action_audit
from shell.data_core.overview import get_overview
from shell.data_core.product_master import list_products, sync_product_master, upsert_product_costs


class ErpLinkageTests(unittest.TestCase):
    def _seed_store(self, db_root: Path, store_id: str = "TESTSTORE") -> Path:
        batches = [
            CanonicalBatch(
                source_name="api://test/inv",
                batch_key="inv-1",
                report_type="fba_inventory",
                rows=(
                    {"sku": "SKU-LOW", "msku": "MSKU-LOW", "asin": "B0LOW", "fba_available": 5, "avg_daily_sales": 1.0, "marketplace": "US"},
                    {"sku": "SKU-HIGH", "msku": "MSKU-HIGH", "asin": "B0HIGH", "fba_available": 200, "avg_daily_sales": 1.0, "marketplace": "US"},
                ),
            ),
            CanonicalBatch(
                source_name="api://test/ads",
                batch_key="ads-1",
                report_type="ad_products",
                rows=(
                    {"portfolio": "P1", "campaign": "Camp-Low-1", "ad_group": "AG1", "sku": "SKU-LOW", "asin": "B0LOW", "spend": 45.0, "ad_sales": 120.0, "orders_7d": 6, "marketplace": "US"},
                    {"portfolio": "P1", "campaign": "Camp-Low-2", "ad_group": "AG2", "sku": "SKU-LOW", "asin": "B0LOW", "spend": 15.0, "ad_sales": 40.0, "orders_7d": 2, "marketplace": "US"},
                    {"portfolio": "P2", "campaign": "Camp-High", "ad_group": "AG1", "sku": "SKU-HIGH", "asin": "B0HIGH", "spend": 2.0, "ad_sales": 0.0, "orders_7d": 0, "marketplace": "US"},
                ),
            ),
            CanonicalBatch(
                source_name="api://test/sales_units",
                batch_key="sales-1",
                report_type="sales_daily",
                rows=(
                    {"sale_date": "2026-11-30", "sku": "SKU-LOW", "asin": "B0LOW", "units": 30, "sales_amount": 600.0, "marketplace": "US"},
                    {"sale_date": "2026-11-30", "sku": "SKU-HIGH", "asin": "B0HIGH", "units": 10, "sales_amount": 200.0, "marketplace": "US"},
                ),
            ),
        ]
        for batch in batches:
            write_batch(store_id, batch, db_root)
        return db_root / store_id / "analytics.db"

    def test_product_master_preserves_costs_on_resync(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_root = Path(tmp)
            db_path = self._seed_store(db_root)
            conn = sqlite3.connect(str(db_path))
            conn.row_factory = sqlite3.Row
            try:
                res1 = sync_product_master(conn)
                self.assertEqual(res1["total"], 2)
                self.assertEqual(res1["missingCostCount"], 2)

                upsert_product_costs(conn, [{"sku": "SKU-LOW", "marketplace": "US", "unit_cost": 3.5, "shipping_cost": 1.5, "fba_fee": 4.0}])
                res2 = sync_product_master(conn)
                self.assertEqual(res2["missingCostCount"], 1)
                listed = list_products(conn)
                low = next(r for r in listed["rows"] if r["sku"] == "SKU-LOW")
                self.assertEqual(low["unit_cost"], 3.5)
            finally:
                conn.close()

            ov = get_overview("TESTSTORE", db_root)
            self.assertEqual(ov["productMaster"], {"total": 2, "missingCostCount": 1})

    def test_stock_ad_linkage_and_profit_summary(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_root = Path(tmp)
            db_path = self._seed_store(db_root)
            conn = sqlite3.connect(str(db_path))
            conn.row_factory = sqlite3.Row
            try:
                sync_product_master(conn)
                upsert_product_costs(conn, [{"sku": "SKU-LOW", "marketplace": "US", "unit_cost": 3.0, "shipping_cost": 1.0, "fba_fee": 4.0, "referral_rate": 0.15}])
                linkage = get_stock_ad_linkage(conn, danger_days=15, overstock_days=90)
                self.assertTrue(linkage["available"])
                self.assertEqual(linkage["throttleCount"], 2)
                self.assertEqual(linkage["boostCount"], 1)
                self.assertEqual(linkage["throttleAlerts"][0]["campaign"], "Camp-Low-1")

                profit = get_profit_summary(conn, days=30)
                self.assertTrue(profit["available"])
                self.assertEqual(profit["totalRevenue"], 800.0)
                self.assertEqual(profit["totalAdSpend"], 62.0)
                # SKU-LOW: rev=600, ad=60, cogs=30*(3+1)=120, fees=30*4 + 600*0.15=210 => net=210
                # SKU-HIGH: rev=200, ad=2, cogs=0, fees=200*0.15=30 => net=168
                self.assertEqual(profit["estimatedNetProfit"], 378.0)

                action_id = record_action_audit(conn, "TESTSTORE", "ad", "throttle", "Camp-Low-1", "Reduce budget", {"pct": -20})
                self.assertTrue(action_id)
            finally:
                conn.close()


if __name__ == "__main__":
    unittest.main()
