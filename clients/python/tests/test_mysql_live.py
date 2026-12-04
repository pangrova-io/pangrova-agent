"""Opt-in tests against a disposable Oracle MySQL orders fixture.

PANGROVA_MYSQL_TEST_CONFIG points to a private JSON file containing host (numeric
loopback), port, database, user, password, and ca_file. The server certificate
covers that IP only. Use a SELECT-only account and the documented orders fixture.
"""

import ipaddress
import json
import os
import ssl
import subprocess
import sys
import time
import unittest
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

from pangrova_connect.model import ConnectionSpec
from pangrova_connect.mysql import open_reader


@unittest.skipUnless(os.getenv("PANGROVA_MYSQL_TEST_CONFIG"), "set PANGROVA_MYSQL_TEST_CONFIG")
class MySQLLiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from mysql.connector import Error

        cls.driver_error = Error
        config = json.loads(Path(os.environ["PANGROVA_MYSQL_TEST_CONFIG"]).read_text())
        if not ipaddress.ip_address(config["host"]).is_loopback:
            raise ValueError("A disposable loopback MySQL fixture is required.")
        cls.spec = ConnectionSpec(
            engine="mysql",
            host=config["host"],
            port=config["port"],
            database=config["database"],
            user=config["user"],
            ca_file=config["ca_file"],
        )
        cls.password = config["password"]

    def test_native_rows_and_duplicate_column_names(self):
        sql = "SELECT id AS item, amount AS item, memo FROM orders ORDER BY id"
        with open_reader(self.spec, self.password, sql) as reader:
            self.assertEqual(reader.columns, ("item", "item", "memo"))
            values = list(reader.rows)
        self.assertEqual(len(values), 3)
        self.assertEqual(sum(row[1] for row in values), Decimal("42.25"))
        self.assertTrue(all(isinstance(row[1], Decimal) for row in values))
        self.assertEqual(sum(row[2] is None for row in values), 1)

    def test_temporal_binary_and_large_integer_values(self):
        sql = """SELECT CAST('-01:02:03.000004' AS TIME(6)), DATE '2026-02-03',
                        UNHEX('00FF'), CAST('18446744073709551615' AS UNSIGNED)"""
        with open_reader(self.spec, self.password, sql) as reader:
            self.assertEqual(
                list(reader.rows),
                [(-timedelta(hours=1, minutes=2, seconds=3, microseconds=4),
                  date(2026, 2, 3), b"\x00\xff", 2**64 - 1)],
            )
        with open_reader(self.spec, self.password, "SELECT id FROM orders WHERE 1 = 0") as empty:
            self.assertEqual(empty.columns, ("id",))
            self.assertEqual(list(empty.rows), [])

    def test_session_is_read_only_with_a_server_execution_limit(self):
        sql = "SELECT @@session.transaction_read_only, @@session.max_execution_time"
        with open_reader(self.spec, self.password, sql) as reader:
            self.assertEqual(list(reader.rows), [(1, self.spec.query_timeout * 1000)])

    def test_partial_read_releases_server_session(self):
        sql = """WITH RECURSIVE series(n) AS (
                    SELECT 1 UNION ALL SELECT n + 1 FROM series WHERE n < 512
                ) SELECT CONNECTION_ID(), n, REPEAT('x', 8192) FROM series"""
        with open_reader(self.spec, self.password, sql) as reader:
            session_id, first, payload = next(reader.rows)
            self.assertEqual((first, len(payload)), (1, 8192))
        self.assertEqual(list(reader.rows), [])
        deadline = time.monotonic() + 5
        lookup = f"SELECT COUNT(*) FROM information_schema.processlist WHERE id = {int(session_id)}"
        while True:
            with open_reader(self.spec, self.password, lookup) as observer:
                (active,) = next(observer.rows)
            if not active:
                break
            if time.monotonic() >= deadline:
                self.fail("The MySQL reader session survived early close.")
            time.sleep(0.05)

    def test_query_error_and_multiple_statements(self):
        for sql in ("SELECT missing_column FROM orders", "SELECT 1; SELECT 2"):
            with self.subTest(sql=sql), self.assertRaises(self.driver_error):
                with open_reader(self.spec, self.password, sql) as reader:
                    list(reader.rows)
        with open_reader(self.spec, self.password, "SELECT 'one; statement'") as reader:
            self.assertEqual(list(reader.rows), [("one; statement",)])

    def test_query_timeout(self):
        from mysql.connector.errors import ReadTimeoutError

        spec = replace(self.spec, query_timeout=1)
        with self.assertRaises(self.driver_error) as failure:
            with open_reader(spec, self.password, "SELECT id FROM orders WHERE SLEEP(5)") as reader:
                list(reader.rows)
        if not isinstance(failure.exception, ReadTimeoutError):
            self.assertEqual(failure.exception.errno, 3024)  # ER_QUERY_TIMEOUT

    def test_rejects_unknown_ca_and_hostname_mismatch(self):
        for spec in (replace(self.spec, ca_file=None), replace(self.spec, host="localhost")):
            with self.subTest(host=spec.host, custom_ca=bool(spec.ca_file)):
                with self.assertRaises(self.driver_error) as failure:
                    with open_reader(spec, self.password, "SELECT 1") as reader:
                        list(reader.rows)
                self.assertIsInstance(failure.exception.__cause__, ssl.SSLCertVerificationError)

    def test_cli_reads_with_verified_tls_and_a_bounded_preview(self):
        args = [sys.executable, "-m", "pangrova_connect.cli", "mysql", "--host", self.spec.host,
                "--port", str(self.spec.port), "--database", self.spec.database, "--user", self.spec.user,
                "--ca-file", self.spec.ca_file, "--password-stdin", "--max-rows", "1", "--sql",
                "SELECT CAST(COUNT(*) AS SIGNED) AS n, SUM(amount) AS total FROM orders UNION ALL SELECT 0, 0.00"]
        result = subprocess.run(args, input=(self.password + "\n").encode(), capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        lines = result.stdout.splitlines(keepends=True)
        self.assertEqual([json.loads(line) for line in lines], [
            {"columns": ["n", "total"]}, {"row": [3, "42.25"]},
            {"rows": 1, "row_bytes": len(lines[1]), "truncated": True},
        ])
