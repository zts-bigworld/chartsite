"""Deterministic accounting and universe selection checks; no upstream requests."""
import unittest
from unittest.mock import patch

from app import heatmap, portfolio


def trade(id, side="buy", qty=10, price=10, fee=0, currency="USD", ts=1, symbol="US:A"):
    return dict(id=id, symbol=symbol, side=side, qty=qty, price=price, fee=fee,
                currency=currency, trade_ts=ts)


class PortfolioTests(unittest.TestCase):
    def summary(self, rows, prices=None, base="USD"):
        with patch.object(portfolio.db, "list_portfolio_trades", return_value=rows), \
             patch.object(portfolio.quotes, "get_quotes", return_value=prices or {}), \
             patch.object(portfolio, "resolve_instrument", return_value={"name": "中文名称"}):
            return portfolio.get_portfolio_summary(base)

    def test_weighted_cost_fees_partial_sell_and_closed_realized(self):
        rows = [trade("a", fee=2), trade("b", price=20, fee=2, ts=2),
                trade("c", side="sell", qty=5, price=30, fee=1, ts=3),
                trade("d", symbol="US:B", qty=1, price=10, ts=1),
                trade("e", symbol="US:B", side="sell", qty=1, price=20, fee=1, ts=2)]
        result = self.summary(list(reversed(rows)), {"US:A": {"price": 25}})
        p = result["positions"][0]
        self.assertEqual(p["name"], "中文名称")
        self.assertAlmostEqual(p["avgCost"], 15.2)
        self.assertAlmostEqual(p["costBasis"], 228)
        self.assertAlmostEqual(p["unrealizedPnl"], 147)
        self.assertAlmostEqual(p["realizedPnl"], 73)
        self.assertAlmostEqual(result["totals"]["realizedPnl"], 82)
        self.assertEqual(p["weightPct"], 100)

    def test_full_close_resets_cost_and_reentry(self):
        result = self.summary([trade("a", fee=1), trade("b", "sell", price=15, fee=2, ts=2),
                               trade("c", qty=2, price=20, ts=3)], {"US:A": {"price": 21}})
        self.assertEqual(result["positions"][0]["costBasis"], 40)
        self.assertEqual(result["totals"]["realizedPnl"], 47)

    def test_fx_cross_conversion_and_missing_quotes(self):
        rows = [trade("a", currency="HKD", qty=1, price=77.8)]
        rates = {"FX:USD/HKD": {"price": 7.78}, "FX:USD/CNY": {"price": 7.25},
                 "US:A": {"price": 155.6}}
        result = self.summary(rows, rates, "CNY")
        self.assertAlmostEqual(result["totals"]["costBasis"], 72.5)
        self.assertAlmostEqual(result["totals"]["marketValue"], 145)
        missing = self.summary(rows)
        self.assertIsNone(missing["totals"]["marketValue"])
        self.assertIsNone(missing["totals"]["unrealizedPnl"])
        self.assertIsNone(missing["positions"][0]["weightPct"])
        self.assertFalse(missing["valuationComplete"])
        self.assertEqual(set(missing["fxFallbackCurrencies"]), {"CNY", "HKD", "TWD"})

    def test_invalid_ledger_rejected_in_chronological_order(self):
        for rows in ([trade("a", "sell")],
                     [trade("a"), trade("b", currency="CNY", ts=2)],
                     [trade("a", qty=float("nan"))],
                     [trade("b", "sell", ts=1), trade("a", ts=2)]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                portfolio.validate_trades(rows)
        # Equal timestamps use the same id tie-breaker as SQLite, regardless of input order.
        portfolio.validate_trades([trade("b", "sell"), trade("a")])

    def test_fx_failure_keeps_position_quote_and_defaults(self):
        with patch.object(portfolio.db, "list_portfolio_trades", return_value=[trade("a")]), \
             patch.object(portfolio.quotes, "get_quotes", side_effect=[{"US:A": {"price": 20}}, RuntimeError("FX down")]), \
             patch.object(portfolio, "resolve_instrument", return_value={}):
            result = portfolio.get_portfolio_summary("CNY")
        self.assertEqual(result["totals"]["marketValue"], 1450)
        self.assertEqual(set(result["fxFallbackCurrencies"]), {"CNY", "HKD", "TWD"})


class HeatmapTests(unittest.TestCase):
    def setUp(self):
        heatmap._CACHE.clear()

    def test_spx_filters_full_snapshot_before_top160_and_cache_isolated(self):
        rows = [dict(symbol=f"US:{i}", marketCap=i + 1, sector="Finance", change=2) for i in range(600)]
        members = [{"symbol": f"US:{i}"} for i in range(350, 600)]
        with patch.object(heatmap.screener, "_snapshot", return_value={"items": rows, "updatedAt": 123}) as snapshot, \
             patch.object(heatmap.preset_groups, "get_preset_group", return_value={"items": members}):
            first = heatmap.get_heatmap()
            items = first["sectors"][0]["items"]
            self.assertEqual(len(items), 160)
            self.assertEqual(items[0]["symbol"], "US:599")
            self.assertEqual(items[-1]["symbol"], "US:440")
            self.assertEqual(first["sectors"][0]["name"], "金融")
            first["sectors"].clear()
            self.assertTrue(heatmap.get_heatmap()["sectors"])
            snapshot.assert_called_once()

    def test_ndx_keeps_all_members_including_missing_quote(self):
        members = [{"symbol": f"US:{i}"} for i in range(101)]
        with patch.object(heatmap.screener, "_snapshot", return_value={"items": [], "updatedAt": 123}), \
             patch.object(heatmap.preset_groups, "get_preset_group", return_value={"items": members}):
            result = heatmap.get_heatmap("us_ndx100")
        self.assertEqual(sum(len(s["items"]) for s in result["sectors"]), 101)
        self.assertIsNone(result["sectors"][0]["items"][0]["close"])

    def test_cn_sector_breadth_and_cap(self):
        rows = [dict(symbol=f"sh.{sector}{i}", sectorCn=f"行业{sector}", turnover=i, marketCap=i)
                for sector in range(20) for i in range(20)]
        with patch.object(heatmap.screener, "_snapshot", return_value={"items": rows, "updatedAt": 123}):
            result = heatmap.get_heatmap("cn_sectors")
        self.assertEqual(len(result["sectors"]), 20)
        self.assertEqual(sum(len(s["items"]) for s in result["sectors"]), 160)
        self.assertTrue(all(len(s["items"]) == 8 for s in result["sectors"]))

    def test_etf_uses_percent_quote_and_does_not_invent_size(self):
        members = [{"symbol": "US:XLK", "sectorCn": "科技", "aum": 123},
                   {"symbol": "US:XLF", "sectorCn": "金融"}]
        with patch.object(heatmap.screener, "_snapshot", return_value={"items": [], "updatedAt": 0}), \
             patch.object(heatmap.preset_groups, "get_preset_group", return_value={"items": members}), \
             patch.object(heatmap, "_fetch_etf_size", return_value=None), \
             patch.object(heatmap.quotes, "get_quotes", return_value={"US:XLK": {"price": 100, "change": 10, "changePct": 2, "updatedAt": 9}}):
            result = heatmap.get_heatmap("us_11_etf")
        items = {i["symbol"]: i for s in result["sectors"] for i in s["items"]}
        self.assertEqual(items["US:XLK"]["change"], 2)
        self.assertEqual(items["US:XLK"]["marketCap"], 123)
        self.assertEqual(items["US:XLK"]["sizeMetric"], "aum")
        self.assertIsNone(items["US:XLF"]["marketCap"])
        self.assertTrue(items["US:XLF"]["sizeMissing"])

    def test_official_aum_table_units(self):
        response = unittest.mock.Mock()
        response.text = '<table><tr><td>Assets Under Management</td><td>$108,358.32 M</td></tr></table>'
        with patch.object(heatmap.requests, "get", return_value=response):
            size = heatmap._fetch_etf_size("XLK")
        self.assertAlmostEqual(size["value"], 108358320000)
        self.assertEqual(size["source"], "https://www.ssga.com/mainfund/XLK")


if __name__ == "__main__":
    unittest.main()
