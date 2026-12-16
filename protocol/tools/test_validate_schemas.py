"""Tests for protocol/tools/validate_schemas.py (B2A-SCHEMAS).

Run: python3 -I -m unittest discover -s protocol/tools -p 'test_*.py'
"""
import copy
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import validate_schemas as vs  # noqa: E402

PROTOCOL = vs.PROTOCOL_DIR


class SchemaMetadataTests(unittest.TestCase):
    def test_every_schema_has_required_metadata(self):
        schemas = vs.discover_schemas(PROTOCOL / "schemas")
        self.assertTrue(schemas, "no *.schema.json found")
        for path in schemas:
            with self.subTest(schema=path.name):
                doc = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(vs.check_metadata(doc), [])

    def test_metadata_check_flags_missing_fields(self):
        problems = vs.check_metadata({"$schema": vs.DRAFT_2020_12})
        joined = " | ".join(problems)
        for key in ("$id", "title", "description", "x-qv-source"):
            self.assertIn(key, joined)

    def test_metadata_check_rejects_other_draft(self):
        doc = {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "$id": "x", "title": "t", "description": "d", "x-qv-source": ["a:1"],
        }
        self.assertTrue(any("$schema" in p for p in vs.check_metadata(doc)))

    def test_every_schema_is_valid_draft_2020_12(self):
        for path in vs.discover_schemas(PROTOCOL / "schemas"):
            with self.subTest(schema=path.name):
                doc = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(vs.check_schema_document(doc), [])


class FixtureTests(unittest.TestCase):
    def test_valid_fixtures_all_validate(self):
        failures = vs.check_all_fixtures(PROTOCOL)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_every_schema_has_at_least_one_valid_fixture(self):
        for path in vs.discover_schemas(PROTOCOL / "schemas"):
            name = vs.schema_name(path)
            with self.subTest(schema=name):
                valid = list((PROTOCOL / "fixtures" / name / "valid").glob("*.json"))
                self.assertTrue(valid, f"no valid fixture for {name}")

    def test_invalid_fixture_with_wrong_keyword_is_reported(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            self._make_mini_tree(tmp, expect_keyword="pattern")
            failures = vs.check_all_fixtures(tmp)
            self.assertTrue(failures, "validator accepted a wrong expected keyword")
            self.assertIn("expected keyword", failures[0])
        finally:
            shutil.rmtree(tmp)

    def test_valid_fixture_that_fails_is_reported(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            self._make_mini_tree(tmp, expect_keyword="type", valid_bad=True)
            failures = vs.check_all_fixtures(tmp)
            self.assertTrue(any("valid fixture rejected" in f for f in failures), failures)
        finally:
            shutil.rmtree(tmp)

    def test_invalid_fixture_with_correct_keyword_passes(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            self._make_mini_tree(tmp, expect_keyword="type")
            self.assertEqual(vs.check_all_fixtures(tmp), [])
        finally:
            shutil.rmtree(tmp)

    def _make_mini_tree(self, root, expect_keyword, valid_bad=False):
        schema = {
            "$schema": vs.DRAFT_2020_12, "$id": "urn:qv:test:mini", "title": "mini",
            "description": "mini", "x-qv-source": ["test:1"],
            "type": "object", "properties": {"n": {"type": "integer"}},
        }
        (root / "schemas").mkdir()
        (root / "schemas" / "mini.schema.json").write_text(json.dumps(schema), encoding="utf-8")
        fx = root / "fixtures" / "mini"
        (fx / "valid").mkdir(parents=True)
        (fx / "invalid").mkdir()
        (fx / "valid" / "ok.json").write_text(json.dumps({"n": 1 if not valid_bad else "x"}), encoding="utf-8")
        (fx / "invalid" / "bad.json").write_text(json.dumps({"n": "x"}), encoding="utf-8")
        (fx / "invalid" / "bad.expect.json").write_text(
            json.dumps({"keyword": expect_keyword, "rule": "n must be an integer"}), encoding="utf-8")


class DriftTests(unittest.TestCase):
    def test_pinned_copies_match_their_recorded_sha256(self):
        problems = vs.check_pins(PROTOCOL)
        self.assertEqual(problems, [], "\n".join(problems))

    def test_pin_check_detects_tampered_copy(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            shutil.copytree(PROTOCOL / "schemas" / "data", tmp / "schemas" / "data")
            shutil.copy(PROTOCOL / "schemas" / "data" / "provenance.json", tmp / "schemas" / "data" / "provenance.json")
            target = tmp / "schemas" / "data" / "error-codes.json"
            target.write_text(target.read_text(encoding="utf-8").replace("ERR_CANON", "ERR_CANON2"), encoding="utf-8")
            problems = vs.check_pins(tmp)
            self.assertTrue(any("error-codes.json" in p for p in problems), problems)
        finally:
            shutil.rmtree(tmp)

    def test_source_comparison_detects_divergent_source(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            src = tmp / "pr71"
            (src / "test-vectors" / "schema").mkdir(parents=True)
            for name in ("error-codes.json", "check-ids.json"):
                shutil.copy(PROTOCOL / "schemas" / "data" / name, src / "test-vectors" / "schema" / name)
            changed = src / "test-vectors" / "schema" / "error-codes.json"
            changed.write_text(changed.read_text(encoding="utf-8") + "\n ", encoding="utf-8")
            problems = vs.check_pins(PROTOCOL, pr71_root=src)
            self.assertTrue(any("source" in p and "error-codes.json" in p for p in problems), problems)
        finally:
            shutil.rmtree(tmp)


PR71_ROOT = os.environ.get("QV_PR71_ROOT")


@unittest.skipUnless(PR71_ROOT, "QV_PR71_ROOT unset: PR #71 source not available")
class PR71SourceTests(unittest.TestCase):
    def test_fixtures_regenerate_byte_identically(self):
        problems = vs.check_fixture_regeneration(PROTOCOL, PR71_ROOT)
        self.assertEqual(problems, [], "\n".join(problems))

    def test_manifest_crosscheck_has_no_unexpected_disagreement(self):
        if shutil_which("node") is None:
            self.skipTest("node not on PATH")
        rows, unexpected = vs.crosscheck_manifest(PROTOCOL, PR71_ROOT)
        self.assertGreaterEqual(len(rows), 1)
        self.assertEqual(unexpected, [], unexpected)

    def test_group_policy_crosscheck_no_unexpected_disagreement(self):
        if shutil_which("node") is None:
            self.skipTest("node not on PATH")
        rows, unexpected = vs.crosscheck_group_policy(PROTOCOL, PR71_ROOT)
        self.assertEqual(unexpected, [], unexpected)
        templates = [r for r in rows if r["kind"] == "transcription"]
        self.assertEqual(len(templates), 3)
        self.assertTrue(all(r["ts"] == "equal" for r in templates), templates)

    def test_governance_cases_have_no_unexpected_verdict(self):
        rows, unexpected = vs.crosscheck_governance_cases(PROTOCOL, PR71_ROOT)
        self.assertEqual(len(rows), 64)
        self.assertEqual(unexpected, [], unexpected)

    def test_crosscheck_detects_schema_stricter_than_ts(self):
        # A valid fixture that the schema would reject must surface as unexpected.
        if shutil_which("node") is None:
            self.skipTest("node not on PATH")
        tmp = Path(tempfile.mkdtemp())
        try:
            shutil.copytree(PROTOCOL / "schemas", tmp / "schemas")
            shutil.copytree(PROTOCOL / "fixtures", tmp / "fixtures")
            m = tmp / "schemas" / "manifest.schema.json"
            doc = json.loads(m.read_text(encoding="utf-8"))
            doc["properties"]["clock_skew_s"] = {"type": "integer", "maximum": 1}
            m.write_text(json.dumps(doc), encoding="utf-8")
            _, unexpected = vs.crosscheck_manifest(tmp, PR71_ROOT)
            self.assertTrue(any(r["schema"] == "reject" and r["kind"] == "valid" for r in unexpected), unexpected)
        finally:
            shutil.rmtree(tmp)


def shutil_which(name):
    return shutil.which(name)


class DocumentedGapTests(unittest.TestCase):
    """Every schema-weaker fixture (semantic-only) must be listed in DISAGREEMENTS.md."""

    def test_every_semantic_only_fixture_is_documented(self):
        text = (PROTOCOL / "schemas" / "DISAGREEMENTS.md").read_text(encoding="utf-8")
        undocumented = []
        for path in vs.discover_schemas(PROTOCOL / "schemas"):
            name = vs.schema_name(path)
            for f in sorted((PROTOCOL / "fixtures" / name / "semantic-only").glob("*.json")):
                if f.name.endswith(".expect.json"):
                    continue
                if f.stem not in text:
                    undocumented.append(f"{name}/{f.stem}")
        self.assertEqual(undocumented, [])


class ErrorCodeDataTests(unittest.TestCase):
    def test_error_code_map_values_are_registry_ids(self):
        data = json.loads((PROTOCOL / "schemas" / "data" / "error-codes.json").read_text(encoding="utf-8"))
        self.assertIn("map", data)
        for key, value in data["map"].items():
            self.assertRegex(key, r"^E_[A-Z0-9_]+$")
            self.assertRegex(value, r"^ERR_[A-Z0-9_]+$")

    def test_check_ids_are_unique_and_prefixed(self):
        data = json.loads((PROTOCOL / "schemas" / "data" / "check-ids.json").read_text(encoding="utf-8"))
        self.assertEqual(len(data["checks"]), len(set(data["checks"])))
        for c in data["checks"]:
            self.assertTrue(c.startswith("chk."), c)


if __name__ == "__main__":
    unittest.main()


# ---------------------------------------------------------------- review round (B2A-SCHEMAS review items 3, 4, 8, 14)
import unittest.mock as _mock  # noqa: E402

sys.path.insert(0, str(PROTOCOL / "tools"))
import derive_fixtures as df  # noqa: E402


class ReviewFixTests(unittest.TestCase):
    def test_derive_requires_explicit_out_directory(self):
        # item 14: the generator must not default to rmtree-ing the in-tree fixtures.
        parser = df.build_parser()
        with self.assertRaises(SystemExit):
            parser.parse_args(["--source", "/nonexistent"])

    def test_mismatched_ts_error_code_fails_the_run(self):
        # item 8: ts_error_mismatch rows must be counted as unexpected (fail the run).
        def fake_ts(pr71_root, items):
            return {it["id"]: ({"ok": True} if it["kind"] == "valid" else {"ok": False, "error": "E_NOT_THE_VECTOR"})
                    for it in items}
        with _mock.patch.object(vs, "run_ts_manifest", fake_ts):
            rows, unexpected = vs.crosscheck_manifest(PROTOCOL, "/unused")
        mismatched = [r for r in rows if "ts_error_mismatch" in r]
        self.assertTrue(mismatched, "expected at least one ts_error_mismatch row")
        self.assertTrue(all(r in unexpected for r in mismatched), "ts_error_mismatch rows must be unexpected")

    def test_lifecycle_validator_is_wired_into_all(self):
        # item 4: the lifecycle validator runs as part of validate_schemas.py --all.
        self.assertEqual(vs.check_lifecycle(PROTOCOL, None), [])


@unittest.skipUnless(PR71_ROOT, "QV_PR71_ROOT unset: PR #71 source not available")
class ReviewFixSourceTests(unittest.TestCase):
    def test_check_id_enum_matches_docs34_table(self):
        # item 3: the schema enum must equal the docs/34 section 9.1 table.
        self.assertEqual(vs.check_check_id_table(PROTOCOL, PR71_ROOT), [])
