"""Exercise the built postgres-preview example against the disposable TLS fixture."""

import ipaddress
import json
import os
from pathlib import Path
import selectors
import subprocess
import sys
import time
import unittest


class NativePreviewTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        config = json.loads(Path(os.environ["PANGROVA_PG_TEST_CONFIG"]).read_text())
        if not ipaddress.ip_address(config["host"]).is_loopback:
            raise ValueError("Native integration tests require a loopback fixture.")
        cls.config = config
        cls.password_line = (config["password"] + "\n").encode()
        cls.client_env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}

    def tearDown(self):
        deadline = time.monotonic() + 6
        while True:
            # Only the independent observer uses the fixture's PG* environment.
            observer = subprocess.run(
                [self.config["psql"], "-XAtw", "-v", "ON_ERROR_STOP=1", "-c",
                 "SELECT count(*) FROM pg_stat_activity WHERE usename = 'fixture_reader'"],
                capture_output=True, text=True, timeout=5, check=True,
            )
            if observer.stdout.strip() == "0":
                return
            if time.monotonic() >= deadline:
                self.fail("PostgreSQL still has a fixture_reader session after the command exited.")
            time.sleep(0.05)

    def command(self, sql, **options):
        parameters = {
            "host": self.config["host"], "port": self.config["port"],
            "database": self.config["database"], "user": self.config["user"],
            "ca-file": self.config["ca_file"], "sql": sql,
        }
        parameters.update(options)
        command = [str(self.binary)]
        for flag, value in parameters.items():
            if value is not None:
                command.extend(["--" + flag.replace("_", "-"), str(value)])
        return command

    def invoke(self, sql, **options):
        result = subprocess.run(
            self.command(sql, **options), input=self.password_line, capture_output=True,
            env=self.client_env, timeout=15,
        )
        self.assertNotIn(self.password_line.rstrip(b"\n"), result.stdout + result.stderr)
        return result

    def preview(self, sql, **options):
        result = self.invoke(sql, **options)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        lines = result.stdout.splitlines(keepends=True)
        records = [json.loads(line) for line in lines]
        self.assertGreaterEqual(len(records), 2)
        header, *rows, summary = records
        self.assertEqual(set(header), {"columns"})
        self.assertEqual(summary["rows"], len(rows))
        self.assertEqual(summary["row_bytes"], sum(map(len, lines[1:-1])))
        return header["columns"], [row["row"] for row in rows], summary

    def rejected(self, sql, **options):
        result = self.invoke(sql, **options)
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(result.stderr.strip())
        self.assertFalse(any("truncated" in json.loads(line) for line in result.stdout.splitlines()))
        return result.stderr.decode()

    def test_query_reads_fixture_and_preserves_positions_and_types(self):
        sql = """SELECT id AS item, amount AS item, sold_on::text AS day, note,
                        9007199254740992::bigint AS large, decode('00ff', 'hex') AS bytes
                 FROM sales ORDER BY id"""
        columns, rows, summary = self.preview(sql)
        self.assertEqual(columns, ["item", "item", "day", "note", "large", "bytes"])
        self.assertEqual(rows, [
            [1, "12.34", "2026-01-10", None, "9007199254740992", {"base64": "AP8="}],
            [2, "90.00", "2026-01-11", "paid", "9007199254740992", {"base64": "AP8="}],
        ])
        self.assertFalse(summary["truncated"])

    def test_supported_scalar_types_and_integer_boundaries(self):
        sql = """SELECT (-32768)::int2, 2147483647::int4,
                        (-9007199254740992)::int8, (-9007199254740991)::int8,
                        9007199254740991::int8, 9007199254740992::int8,
                        true, false, 'text'::text, 'é'::varchar, 'q'::char(3),
                        decode('00ff', 'hex'), NULL::bytea, NULL::int2, NULL::bool"""
        _, rows, summary = self.preview(sql)
        self.assertEqual(rows, [[
            -32768, 2147483647, "-9007199254740992", -9007199254740991,
            9007199254740991, "9007199254740992", True, False, "text", "é", "q  ",
            {"base64": "AP8="}, None, None, None,
        ]])
        self.assertFalse(summary["truncated"])

    def test_zero_column_statement_and_non_query_are_rejected(self):
        for sql in ("SELECT FROM sales", "SET LOCAL application_name = 'preview-test'"):
            with self.subTest(sql=sql):
                self.assertIn("result set", self.rejected(sql).lower())

    def test_verified_tls_reader_identity_and_read_only_transaction(self):
        sql = """SELECT current_user::text, current_setting('transaction_read_only')::bool,
                        has_table_privilege(current_user, 'sales', 'INSERT'), ssl
                 FROM pg_stat_ssl WHERE pid = pg_backend_pid()"""
        _, rows, _ = self.preview(sql)
        self.assertEqual(rows, [["fixture_reader", True, False, True]])

    def test_empty_preview_keeps_columns(self):
        columns, rows, summary = self.preview("SELECT note FROM sales WHERE false")
        self.assertEqual((columns, rows), (["note"], []))
        self.assertEqual(summary, {"rows": 0, "row_bytes": 0, "truncated": False})

    def test_row_cap_stops_before_slow_tail(self):
        sql = """SELECT CASE WHEN i = 4096 THEN (SELECT 0 FROM pg_sleep(5)) ELSE i END AS i
                 FROM generate_series(1, 4096) AS g(i)"""
        _, rows, summary = self.preview(sql, max_rows=1, query_timeout=2)
        self.assertEqual(rows, [[1]])
        self.assertTrue(summary["truncated"])
        _, _, exact = self.preview("SELECT 1", max_rows=1)
        self.assertFalse(exact["truncated"])

    def test_byte_cap_uses_encoded_utf8_row_records(self):
        sql = "SELECT 'é🙂'::text"
        _, rows, only = self.preview(sql)
        self.assertEqual(rows, [["é🙂"]])
        limit = only["row_bytes"]
        _, rows, too_large = self.preview(sql, max_bytes=limit - 1)
        self.assertEqual(rows, [])
        self.assertTrue(too_large["truncated"])
        _, _, exact = self.preview(sql, max_bytes=limit)
        self.assertFalse(exact["truncated"])
        _, rows, partial = self.preview(sql + " FROM generate_series(1,2)", max_bytes=limit)
        self.assertEqual(rows, [["é🙂"]])
        self.assertTrue(partial["truncated"])

    def test_untrusted_ca_and_hostname(self):
        self.rejected("SELECT 1", **{"ca-file": self.config["wrong_ca_file"]})
        self.rejected("SELECT 1", host="localhost")

    def test_timeout(self):
        message = self.rejected("SELECT 1 AS delayed FROM pg_sleep(5)", query_timeout=1)
        self.assertRegex(message, r"(?i)timed out|SQLSTATE 57014")

    def test_single_statement_and_query_error(self):
        self.assertIn("42601", self.rejected("SELECT 1; SELECT 2"))
        self.assertIn("42703", self.rejected("SELECT missing_column FROM sales"))
        _, rows, _ = self.preview("SELECT 'one; statement'::text")
        self.assertEqual(rows, [["one; statement"]])

    def test_decimal_format_matches_postgresql(self):
        sql = """SELECT v, v::text FROM (VALUES
                    (0.0000::numeric), (1::numeric), (-100000000::numeric),
                    (-0.00000001230::numeric), (123456789012345678901234567890.120030040000::numeric),
                    (1e40::numeric), (1e-37::numeric), (56789::numeric(4, -2)),
                    ('NaN'::numeric), ('Infinity'::numeric), ('-Infinity'::numeric),
                    (NULL::numeric)) AS input(v)"""
        _, rows, summary = self.preview(sql)
        self.assertEqual(len(rows), 12)
        self.assertFalse(summary["truncated"])
        for number, server_text in rows:
            self.assertEqual(number, server_text)
        self.assertIn(["-0.00000001230"] * 2, rows)

    def test_decimal_respects_exact_byte_cap(self):
        sql = "SELECT 98765432109876543210.000::numeric"
        _, rows, summary = self.preview(sql)
        self.assertEqual(rows, [["98765432109876543210.000"]])
        _, exact_rows, exact = self.preview(sql, max_bytes=summary["row_bytes"])
        self.assertEqual(exact_rows, rows)
        self.assertFalse(exact["truncated"])
        _, short_rows, short = self.preview(sql, max_bytes=summary["row_bytes"] - 1)
        self.assertEqual(short_rows, [])
        self.assertTrue(short["truncated"])
        for value in ("1e131071", "1e-16383"):
            _, rows, summary = self.preview(f"SELECT {value}::numeric", max_bytes=32)
            self.assertEqual((rows, summary["row_bytes"], summary["truncated"]), ([], 0, True))

    def test_unsupported_type_has_explicit_diagnostic(self):
        message = self.rejected("SELECT interval '1 day' AS duration")
        self.assertIn("interval", message.lower())

    def test_closed_output_releases_reader(self):
        sql = "SELECT i, repeat('x', 8192) AS payload FROM generate_series(1, 8192) AS g(i)"
        with subprocess.Popen(
            self.command(sql, max_rows=8192, max_bytes=64 * 1024 * 1024),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=self.client_env,
        ) as process:
            try:
                process.stdin.write(self.password_line)
                process.stdin.close()
                with selectors.DefaultSelector() as selector:
                    selector.register(process.stdout, selectors.EVENT_READ)
                    self.assertTrue(selector.select(timeout=10), "Timed out waiting for the preview header")
                self.assertEqual(json.loads(process.stdout.readline())["columns"], ["i", "payload"])
                process.stdout.close()
                self.assertNotEqual(process.wait(timeout=8), 0)
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: live_preview.py /path/to/postgres-preview")
    NativePreviewTest.binary = Path(sys.argv.pop()).resolve(strict=True)
    unittest.main(verbosity=2)
