import sqlite3
import tempfile
import unittest
from pathlib import Path

from shell.data_core.connectors import CanonicalBatch, write_batch
from shell.data_core.overview import get_overview


class ConnectorContractTests(unittest.TestCase):
    def test_api_batches_share_the_same_tables_as_file_imports(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            sales = CanonicalBatch("api://saihu/sales", "2026-11-30", "sales_daily", (
                {"sale_date": "2026-11-30", "sku": "SKU-A", "units": 3, "sales_amount": 39.5, "orders": 2},
                {"sale_date": "2026-11-30", "sku": "SKU-B", "units": 5},
            ))
            self.assertEqual(write_batch("SHOP_US", sales, root)["rows"], 2)
            self.assertEqual(write_batch("SHOP_US", sales, root)["status"], "already_imported")
            self.assertFalse(get_overview("SHOP_DE", root)["available"])
            self.assertEqual(get_overview("SHOP_US", root)["sales"]["units7d"], 8)
            db = sqlite3.connect(root / "SHOP_US" / "analytics.db")
            try:
                self.assertEqual(db.execute("SELECT sales_amount,orders FROM fact_sales_daily WHERE sku='SKU-A'").fetchone(),
                                 (39.5, 2))
            finally:
                db.close()

            ads = CanonicalBatch("api://amazon-ads/products", "2026-11-30", "ad_products", (
                {"portfolio": "P1", "campaign": "C1", "ad_group": "G1", "sku": "SKU-A", "spend": 2},
                {"portfolio": "P2", "campaign": "C2", "ad_group": "G2", "sku": "SKU-A", "spend": 4},
            ))
            write_batch("SHOP_US", ads, root)
            db = sqlite3.connect(root / "SHOP_US" / "analytics.db")
            try:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM fact_ad_products").fetchone()[0], 2)
                self.assertEqual(db.execute("SELECT COUNT(DISTINCT campaign) FROM dim_campaign").fetchone()[0], 2)
            finally:
                db.close()

    def test_invalid_batch_rolls_back_and_scientific_ids_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            invalid = CanonicalBatch("api://amazon-ads/search-terms", "2026-11-30", "search_terms", (
                {"campaign": "C1", "search_term": "case", "campaign_id": "1.234E+17"},
            ))
            with self.assertRaisesRegex(ValueError, "Scientific notation"):
                write_batch("SHOP_US", invalid, root)
            db = sqlite3.connect(root / "SHOP_US" / "analytics.db")
            try:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM source_files").fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM fact_search_terms").fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT status FROM sync_jobs").fetchone()[0], "failed")
            finally:
                db.close()

    def test_api_placement_rows_keep_distinct_campaigns(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            batch = CanonicalBatch("api://amazon-ads/placement", "2026-11-30", "placement", (
                {"campaign": "A", "placement": "TOS", "spend": 3},
                {"campaign": "B", "placement": "TOS", "spend": 4},
            ))
            self.assertEqual(write_batch("SHOP", batch, root)["rows"], 2)
            self.assertEqual(write_batch("SHOP", batch, root)["status"], "already_imported")
            db = sqlite3.connect(root / "SHOP" / "analytics.db")
            try:
                self.assertEqual(db.execute("SELECT campaign,spend FROM fact_placement ORDER BY source_row").fetchall(),
                                 [("A", 3), ("B", 4)])
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
