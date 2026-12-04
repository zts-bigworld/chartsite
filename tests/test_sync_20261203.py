"""Drawing synchronization and editable preset groups with isolated SQLite storage."""
from contextlib import ExitStack
from copy import deepcopy
import importlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import db, preset_groups, security, universe


ROOT = Path(__file__).resolve().parents[1]
with patch.dict(os.environ, {"CHARTSITE_STATIC": str(ROOT / "static"),
                             "CF_ACCESS_AUD": "", "CF_ACCESS_TEAM_DOMAIN": ""}):
    main = importlib.import_module("app.main")


def instrument(symbol):
    if symbol not in {"US:A", "US:B", "US:C"}:
        return None
    return {"symbol": symbol, "name": symbol, "market": "us", "source": "Yahoo Finance",
            "code": symbol[3:], "intervals": ["1h", "1d", "1w"]}


class IsolatedStorageTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        temp = self.stack.enter_context(tempfile.TemporaryDirectory(dir=ROOT, prefix=".sync-db-"))
        path = str(Path(temp) / "charts.db")
        self.stack.enter_context(patch.object(db, "DB_PATH", path))
        self.stack.enter_context(patch.object(main.db, "DB_PATH", path))
        db.init_db()


class SyncedDrawingStorageTests(IsolatedStorageTests):
    def test_migrate_legacy_intervals_preserves_sources_and_persists_once(self):
        daily = [{"id": "daily", "name": "segment", "extendData": {"color": "red"}},
                 {"id": "existing-source", "extendData": {"sourceInterval": "4h", "note": "keep"}}]
        weekly = [{"id": "weekly", "name": "ray"}]
        db.save_drawings("US:A", "1d", json.dumps(daily))
        db.save_drawings("US:A", "1w", json.dumps(weekly))
        db.save_drawings("US:B", "1h", '[{"id":"other-symbol"}]')

        self.assertEqual(db.SYNC_DRAWINGS_INTERVAL, "__all__")
        self.assertIsNone(db.load_drawings("US:A", db.SYNC_DRAWINGS_INTERVAL))
        expected = [
            {**daily[0], "extendData": {"color": "red", "sourceInterval": "1d"}},
            daily[1], {**weekly[0], "extendData": {"sourceInterval": "1w"}},
        ]
        self.assertEqual(db.load_drawings_synced("US:A"), expected)
        persisted = db.load_drawings("US:A", db.SYNC_DRAWINGS_INTERVAL)
        self.assertEqual(json.loads(persisted), expected)
        self.assertEqual(json.loads(db.load_drawings("US:A", "1d")), daily)
        self.assertEqual(json.loads(db.load_drawings("US:A", "1w")), weekly)
        self.assertIsNone(db.load_drawings("US:B", db.SYNC_DRAWINGS_INTERVAL))

        # Once migrated, subsequent legacy edits must not remigrate or duplicate overlays.
        db.save_drawings("US:A", "1h", '[{"id":"late-legacy"}]')
        for _ in range(2):
            self.assertEqual(db.load_drawings_synced("US:A"), expected)
            self.assertEqual(db.load_drawings("US:A", db.SYNC_DRAWINGS_INTERVAL), persisted)

    def test_synced_save_roundtrip_replaces_and_retains_explicit_empty_state(self):
        db.save_drawings("US:A", "1d", '[{"id":"legacy"}]')
        overlays = [{"id": "synced", "extendData": {"sourceInterval": "1h", "note": "趋势"},
                     "points": [{"timestamp": 123, "value": 42.5}]}]
        db.save_drawings_synced("US:A", overlays)
        self.assertEqual(db.load_drawings_synced("US:A"), overlays)
        self.assertEqual(json.loads(db.load_drawings("US:A", "__all__")), overlays)
        self.assertEqual(json.loads(db.load_drawings("US:A", "1d")), [{"id": "legacy"}])
        db.save_drawings_synced("US:A", [])
        self.assertEqual(db.load_drawings_synced("US:A"), [])
        self.assertEqual(json.loads(db.load_drawings("US:A", "__all__")), [])
        self.assertEqual(db.load_drawings_synced("US:B"), [])


class SyncApiTests(IsolatedStorageTests):
    def setUp(self):
        super().setUp()
        self.builtin = {"id": "builtin_test", "categoryId": "test", "name": "Builtin",
                        "shortName": "Base", "benchmarkSymbol": "US:A", "source": "fixture",
                        "count": 2, "items": [{"symbol": "US:A"}, {"symbol": "US:B"}]}
        data = {"categories": [{"id": "test", "label": "Test"}],
                "groups": [self.builtin], "extra_instruments": {}, "updatedAt": 123}
        self.stack.enter_context(patch.object(preset_groups, "_data", side_effect=lambda: deepcopy(data)))
        self.stack.enter_context(patch.object(preset_groups, "_builtin_groups",
                                             side_effect=lambda: {self.builtin["id"]: deepcopy(self.builtin)}))
        self.stack.enter_context(patch.object(universe, "resolve_instrument", side_effect=instrument))
        self.stack.enter_context(patch.object(security, "COUNTERS", security._Counters()))
        # Construct without a context manager so no lifespan or background workers run.
        self.client = TestClient(main.app)
        self.stack.callback(self.client.close)

    def request_json(self, method, url, **kwargs):
        response = self.client.request(method, url, **kwargs)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def detail(self, group_id):
        return self.request_json("GET", f"/api/preset-groups/{group_id}")

    def symbols(self, group):
        return [item["symbol"] for item in group["items"]]

    def test_drawing_http_sync_and_per_interval_storage_remain_separate(self):
        for interval, overlay_id in (("1d", "daily"), ("1w", "weekly")):
            result = self.request_json("POST", "/api/drawings", json={
                "symbol": "US:A", "interval": interval, "sync": False,
                "overlays": [{"id": overlay_id}],
            })
            self.assertEqual(result, {"ok": True, "sync": False, "count": 1})
        migrated = self.request_json("GET", "/api/drawings", params={
            "symbol": "US:A", "interval": "1h", "sync": True,
        })
        self.assertTrue(migrated["sync"])
        self.assertEqual({row["id"] for row in migrated["overlays"]}, {"daily", "weekly"})
        self.assertEqual({row["extendData"]["sourceInterval"] for row in migrated["overlays"]}, {"1d", "1w"})

        synced = [{"id": "shared", "extendData": {"sourceInterval": "1h"}}]
        result = self.request_json("POST", "/api/drawings", json={
            "symbol": "US:A", "interval": "1h", "sync": True, "overlays": synced,
        })
        self.assertEqual(result, {"ok": True, "sync": True, "count": 1})
        for interval in ("1h", "1d", "1w"):
            response = self.request_json("GET", "/api/drawings", params={
                "symbol": "US:A", "interval": interval, "sync": True,
            })
            self.assertEqual(response, {"symbol": "US:A", "interval": interval,
                                        "sync": True, "overlays": synced})
        for interval, expected in (("1d", [{"id": "daily"}]), ("1w", [{"id": "weekly"}]), ("1h", [])):
            response = self.request_json("GET", "/api/drawings", params={
                "symbol": "US:A", "interval": interval, "sync": False,
            })
            self.assertFalse(response["sync"])
            self.assertEqual(response["overlays"], expected)
        self.request_json("POST", "/api/drawings", json={
            "symbol": "US:A", "interval": "1d", "sync": False, "overlays": [{"id": "local-edit"}],
        })
        self.assertEqual(db.load_drawings_synced("US:A"), synced)
        self.assertEqual(json.loads(db.load_drawings("US:A", "1d")), [{"id": "local-edit"}])
        other = self.request_json("GET", "/api/drawings", params={
            "symbol": "US:B", "interval": "1d", "sync": True,
        })
        self.assertEqual(other["overlays"], [])

    def test_drawings_all_interval_is_an_explicit_sync_alias(self):
        result = self.request_json("POST", "/api/drawings", json={
            "symbol": "US:A", "interval": "__all__", "sync": False, "overlays": [{"id": "alias"}],
        })
        self.assertTrue(result["sync"])
        response = self.request_json("GET", "/api/drawings", params={
            "symbol": "US:A", "interval": "__all__", "sync": False,
        })
        self.assertTrue(response["sync"])
        self.assertEqual(response["overlays"], [{"id": "alias"}])

    def test_preset_gets_are_no_store_and_do_not_write_state(self):
        for url in ("/api/preset-groups", "/api/preset-groups/builtin_test"):
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.headers["cache-control"], "no-store")
        summaries = self.request_json("GET", "/api/preset-groups")
        self.assertEqual([group["id"] for group in summaries["groups"]], ["builtin_test"])
        self.assertFalse(summaries["hasCustomChanges"])
        self.assertNotIn("items", summaries["groups"][0])
        self.assertEqual(self.symbols(self.detail("builtin_test")), ["US:A", "US:B"])
        self.assertEqual(db.load_preset_groups_state(), db.DEFAULT_PRESET_GROUPS_STATE)
        with db.connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM preset_groups_state").fetchone()[0], 0)

    def test_category_rename_preserves_ids_groups_and_override_fields(self):
        original = self.detail("builtin_test")
        with db.edit_preset_groups_state() as state:
            state["categoryOverrides"]["test"] = {"extra": "preserved"}
        renamed = self.request_json("PUT", "/api/preset-groups/categories/test", json={"label": " 新分类 "})
        self.assertEqual((renamed["ok"], renamed["id"], renamed["label"]), (True, "test", "新分类"))
        category = next(cat for cat in renamed["categories"] if cat["id"] == "test")
        self.assertTrue(category["isModified"])
        self.assertEqual(category["label"], "新分类")
        override = db.load_preset_groups_state()["categoryOverrides"]["test"]
        self.assertEqual(override["extra"], "preserved")
        self.assertGreater(override["updatedAt"], 0)
        self.assertEqual(self.detail("builtin_test"), original)
        custom = self.request_json("POST", "/api/preset-groups", json={
            "name": "Custom", "newCategoryLabel": "研究", "autoFillConstituents": False})
        category_id = custom["categoryId"]
        renamed = self.request_json("PUT", f"/api/preset-groups/categories/{category_id}", json={"label": "自选"})
        stored = next(cat for cat in db.load_preset_groups_state()["customCategories"] if cat["id"] == category_id)
        self.assertEqual(stored["label"], "自选")
        self.assertGreater(stored["updatedAt"], 0)
        self.assertNotIn(category_id, db.load_preset_groups_state()["categoryOverrides"])
        self.assertEqual(self.detail(custom["id"])["categoryId"], category_id)
        before = db.load_preset_groups_state()
        self.assertEqual(self.client.put("/api/preset-groups/categories/test", json={"label": "  "}).status_code, 400)
        self.assertEqual(self.client.put("/api/preset-groups/categories/missing", json={"label": "x"}).status_code, 404)
        self.assertEqual(db.load_preset_groups_state(), before)

    def test_custom_group_create_update_add_and_remove_are_persistent(self):
        created = self.request_json("POST", "/api/preset-groups", json={
            "name": " Custom ", "shortName": "Mine", "newCategoryLabel": "研究",
            "benchmarkSymbol": "US:A", "items": ["US:A"], "autoFillConstituents": False,
        })
        group_id = created["id"]
        self.assertTrue(created["isCustom"])
        self.assertEqual(created["name"], "Custom")
        self.assertEqual(self.symbols(created), ["US:A"])
        state = db.load_preset_groups_state()
        self.assertEqual(state["customGroups"][group_id]["name"], "Custom")
        self.assertEqual(state["customCategories"][0]["id"], created["categoryId"])
        self.assertEqual(state["customCategories"][0]["label"], "研究")

        updated = self.request_json("PUT", f"/api/preset-groups/{group_id}", json={
            "name": "Renamed", "shortName": "R", "categoryId": "test", "benchmarkSymbol": "US:B",
        })
        self.assertEqual((updated["name"], updated["shortName"], updated["categoryId"],
                          updated["benchmarkSymbol"]), ("Renamed", "R", "test", "US:B"))
        added = self.request_json("POST", f"/api/preset-groups/{group_id}/items", json={
            "symbols": ["US:A", {"symbol": "US:B", "weight": "25%"}, "US:C", "US:C"],
            "autoFillEtf": False,
        })
        self.assertEqual((added["addedCount"], added["autoFilledCount"]), (2, 0))
        self.assertEqual(self.symbols(added["group"]), ["US:A", "US:B", "US:C"])
        removed = self.request_json("POST", f"/api/preset-groups/{group_id}/items/remove",
                                    json={"symbol": "US:A"})
        self.assertEqual(self.symbols(removed), ["US:B", "US:C"])
        self.assertEqual(removed["count"], 2)
        self.assertEqual(self.detail(group_id), removed)
        stored = db.load_preset_groups_state()["customGroups"][group_id]
        self.assertEqual(stored["name"], "Renamed")
        self.assertEqual(stored["benchmarkSymbol"], "US:B")
        self.assertEqual(stored["items"], removed["items"])
        self.assertEqual(stored["items"][0]["weight"], "25%")
        self.assertEqual(db.export_workspace_db()["presetGroupsState"], db.load_preset_groups_state())
        summaries = self.request_json("GET", "/api/preset-groups")
        self.assertTrue(summaries["hasCustomChanges"])
        self.assertEqual(next(group for group in summaries["groups"] if group["id"] == group_id)["count"], 2)

    def test_builtin_soft_delete_and_reset_restore_visible_and_stored_state(self):
        custom = self.request_json("POST", "/api/preset-groups", json={
            "name": "Keep me", "newCategoryLabel": "Custom category", "autoFillConstituents": False,
        })
        updated = self.request_json("PUT", "/api/preset-groups/builtin_test", json={"name": "Override"})
        self.assertTrue(updated["isModified"])
        self.assertEqual(db.load_preset_groups_state()["groupOverrides"]["builtin_test"]["name"], "Override")
        deleted = self.request_json("DELETE", "/api/preset-groups/builtin_test")
        self.assertEqual(deleted, {"ok": True, "deletedId": "builtin_test"})
        self.assertTrue(db.load_preset_groups_state()["groupOverrides"]["builtin_test"]["deleted"])
        self.assertEqual(self.client.get("/api/preset-groups/builtin_test").status_code, 404)
        summaries = self.request_json("GET", "/api/preset-groups")
        self.assertNotIn("builtin_test", {group["id"] for group in summaries["groups"]})
        self.assertEqual(self.builtin["name"], "Builtin")

        reset = self.request_json("POST", "/api/preset-groups/reset", json={"groupId": "builtin_test"})
        self.assertTrue(reset["ok"])
        self.assertIn("builtin_test", {group["id"] for group in reset["groups"]})
        restored = self.detail("builtin_test")
        self.assertEqual(restored["name"], "Builtin")
        self.assertFalse(restored["isModified"])
        self.assertEqual(self.symbols(restored), ["US:A", "US:B"])
        self.assertEqual(db.load_preset_groups_state()["groupOverrides"], {})
        self.assertEqual(self.detail(custom["id"])["name"], "Keep me")

        # Default reset retains custom groups; an explicit full reset removes them.
        self.request_json("POST", "/api/preset-groups/reset", json={})
        self.assertIn(custom["id"], db.load_preset_groups_state()["customGroups"])
        reset = self.request_json("POST", "/api/preset-groups/reset", json={"keepCustom": False})
        self.assertFalse(reset["hasCustomChanges"])
        self.assertEqual([group["id"] for group in reset["groups"]], ["builtin_test"])
        self.assertEqual(db.load_preset_groups_state(), db.DEFAULT_PRESET_GROUPS_STATE)
        self.assertEqual(self.client.get(f"/api/preset-groups/{custom['id']}").status_code, 404)


if __name__ == "__main__":
    unittest.main()
