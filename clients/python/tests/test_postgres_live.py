"""Loopback integration tests for the native PostgreSQL reader.

Set PANGROVA_TEST_PG_BINDIR to an absolute PostgreSQL bin directory to opt in.
PANGROVA_REQUIRE_PG_LIVE=1 makes a missing bindir a setup error.
PANGROVA_TEST_PG_TLS=1 requires an SSL-enabled server and openssl.
An isolated cluster, login roles and business data are created for this suite.
"""

import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from dataclasses import replace
from datetime import date
from decimal import Decimal
from pathlib import Path


def run_command(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} failed: {result.stdout}{result.stderr}")


def create_certificates(directory):
    # The test server is reachable only by loopback IP. Its certificate must
    # therefore contain an iPAddress SAN for libpq's verify-full check.
    def openssl(*args):
        run_command("openssl", *args)

    for name in ("ca", "unrelated-ca"):
        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-subj", f"/CN=Test {name}", "-addext", "basicConstraints=critical,CA:TRUE",
                "-keyout", directory / f"{name}.key", "-out", directory / f"{name}.crt")
    openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=loopback",
            "-keyout", directory / "server.key", "-out", directory / "server.csr")
    (directory / "server.key").chmod(0o600)
    extensions = directory / "server.ext"
    extensions.write_text("subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n")
    openssl("x509", "-req", "-in", directory / "server.csr",
            "-CA", directory / "ca.crt", "-CAkey", directory / "ca.key",
            "-CAcreateserial", "-days", "1", "-extfile", extensions,
            "-out", directory / "server.crt")


class PostgreSQLReaderLiveTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bindir_value = os.environ.get("PANGROVA_TEST_PG_BINDIR")
        cls.tls_enabled = os.environ.get("PANGROVA_TEST_PG_TLS") == "1"
        if not bindir_value:
            if cls.tls_enabled or os.environ.get("PANGROVA_REQUIRE_PG_LIVE") == "1":
                raise RuntimeError("Live PostgreSQL tests require PANGROVA_TEST_PG_BINDIR")
            raise unittest.SkipTest("Set PANGROVA_TEST_PG_BINDIR to run a disposable PostgreSQL server")
        bindir = Path(bindir_value)
        if not bindir.is_absolute():
            raise ValueError("PANGROVA_TEST_PG_BINDIR must be absolute")
        import psycopg
        from pangrova_connect.model import ConnectionSpec
        from pangrova_connect.postgres import open_reader

        cls.psycopg = psycopg
        cls.open_reader = staticmethod(open_reader)
        temp = tempfile.TemporaryDirectory(prefix="pangrova-pg-")
        cls.addClassCleanup(temp.cleanup)
        root = Path(temp.name)
        data = root / "data"
        cls.data = data
        administrator_password = secrets.token_hex(24)
        pwfile = root / "init-password"
        pwfile.write_text(administrator_password + "\n")
        pwfile.chmod(0o600)
        run_command(bindir / "initdb", "-D", data, "-U", "fixture_admin",
                    "--auth=scram-sha-256", "--encoding=UTF8", "--no-locale",
                    "--no-sync", f"--pwfile={pwfile}")
        pwfile.unlink()
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        settings = f"listen_addresses='127.0.0.1'\nunix_socket_directories=''\nport={port}\n"
        if cls.tls_enabled:
            create_certificates(data)
            settings += "ssl=on\n"
        with (data / "postgresql.conf").open("a") as config:
            config.write("\n" + settings)

        def stop_server():
            if (data / "postmaster.pid").exists():
                run_command(bindir / "pg_ctl", "-D", data, "-m", "fast", "-w", "-t", "20", "stop")

        cls.addClassCleanup(stop_server)
        log = root / "postgres.log"
        try:
            run_command(bindir / "pg_ctl", "-D", data, "-w", "-t", "20", "-l", log, "start")
        except RuntimeError as exc:
            raise RuntimeError(log.read_text() if log.exists() else str(exc)) from exc

        cls.admin = psycopg.connect(host="127.0.0.1", port=port, dbname="postgres",
                                    user="fixture_admin", password=administrator_password,
                                    sslmode="disable", connect_timeout=5, autocommit=True)
        cls.addClassCleanup(cls.admin.close)
        cls.password = secrets.token_hex(24)
        cls.admin.execute(psycopg.sql.SQL("CREATE ROLE fixture_reader LOGIN PASSWORD {}")
                          .format(psycopg.sql.Literal(cls.password)))
        cls.admin.execute("CREATE TABLE sales (id bigint PRIMARY KEY, amount numeric(12,2), sold_on date, note text)")
        cls.admin.execute("INSERT INTO sales VALUES (1, 12.34, '2026-01-10', NULL), (2, 90.00, '2026-01-11', 'paid')")
        cls.admin.execute("GRANT USAGE ON SCHEMA public TO fixture_reader")
        cls.admin.execute("GRANT SELECT ON sales TO fixture_reader")
        cls.spec = ConnectionSpec(engine="postgresql", host="127.0.0.1", port=port,
                                  database="postgres", user="fixture_reader", tls="disable",
                                  ca_file=None, connect_timeout=5, query_timeout=1)

    def assert_reader_disconnected(self):
        deadline = time.monotonic() + 3
        while True:
            count, = self.admin.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE usename = 'fixture_reader'"
            ).fetchone()
            if not count:
                return
            if time.monotonic() >= deadline:
                self.fail(f"{count} reader session(s) still connected")
            time.sleep(0.05)

    def test_typed_rows_and_columns(self):
        with self.open_reader(self.spec, self.password, "SELECT id, amount, sold_on, note FROM sales ORDER BY id") as reader:
            self.assertEqual(reader.columns, ("id", "amount", "sold_on", "note"))
            self.assertEqual(list(reader.rows), [
                (1, Decimal("12.34"), date(2026, 1, 10), None),
                (2, Decimal("90.00"), date(2026, 1, 11), "paid"),
            ])
        self.assert_reader_disconnected()

    def test_zero_column_result(self):
        with self.open_reader(self.spec, self.password, "SELECT FROM sales LIMIT 1") as reader:
            self.assertEqual(reader.columns, ())
            self.assertEqual(list(reader.rows), [()])

    def test_server_read_only_and_statement_timeout(self):
        query = """
            SELECT current_user, current_setting('transaction_read_only')::boolean,
                   setting::integer, has_table_privilege(current_user, 'sales', 'INSERT')
            FROM pg_settings WHERE name = 'statement_timeout'
        """
        with self.open_reader(self.spec, self.password, query) as reader:
            self.assertEqual(list(reader.rows), [("fixture_reader", True, 1000, False)])

    def test_query_timeout_closes_reader(self):
        with self.assertRaises(self.psycopg.errors.QueryCanceled):
            with self.open_reader(self.spec, self.password, "SELECT pg_sleep(5)") as reader:
                next(reader.rows)
        self.assert_reader_disconnected()

    def test_query_error_closes_reader(self):
        with self.assertRaises(self.psycopg.errors.UndefinedColumn):
            with self.open_reader(self.spec, self.password, "SELECT missing_column FROM sales") as reader:
                list(reader.rows)
        self.assert_reader_disconnected()

    def test_early_exit_closes_reader(self):
        # Eager fetching would reach the last row and hit the one-second timeout.
        query = "SELECT i, CASE WHEN i = 4096 THEN pg_sleep(3) END FROM generate_series(1, 4096) AS g(i)"
        with self.open_reader(self.spec, self.password, query) as reader:
            self.assertEqual(next(reader.rows), (1, None))
        with self.assertRaises(StopIteration):
            next(reader.rows)
        self.assert_reader_disconnected()

    def test_cli_preview_and_query_error(self):
        def invoke(query):
            return subprocess.run(
                [sys.executable, "-m", "pangrova_connect.cli", "postgresql",
                 "--host", self.spec.host, "--port", str(self.spec.port),
                 "--database", self.spec.database, "--user", self.spec.user,
                 "--tls", "disable", "--password-stdin", "--sql", query, "--max-rows", "1"],
                input=(self.password + "\n").encode(), capture_output=True, timeout=15,
            )

        preview = invoke("SELECT id, amount, sold_on, note FROM sales ORDER BY id")
        self.assertEqual(preview.returncode, 0, preview.stderr)
        lines = preview.stdout.splitlines(keepends=True)
        self.assertEqual(len(lines), 3)
        self.assertEqual([json.loads(line) for line in lines], [
            {"columns": ["id", "amount", "sold_on", "note"]},
            {"row": [1, "12.34", "2026-01-10", None]},
            {"rows": 1, "row_bytes": len(lines[1]), "truncated": True},
        ])
        self.assert_reader_disconnected()

        failure = invoke("SELECT missing_column FROM sales")
        self.assertNotEqual(failure.returncode, 0)
        self.assertIn(b"42703", failure.stderr)
        self.assertFalse(any("rows" in json.loads(line) for line in failure.stdout.splitlines()))
        self.assert_reader_disconnected()

    def test_verify_full(self):
        if not self.tls_enabled:
            self.skipTest("Set PANGROVA_TEST_PG_TLS=1 to require an SSL-enabled PostgreSQL server")
        spec = replace(self.spec, tls="verify-full", ca_file=str(self.data / "ca.crt"))
        with self.open_reader(spec, self.password, "SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()") as reader:
            self.assertEqual(list(reader.rows), [(True,)])
        untrusted = replace(spec, ca_file=str(self.data / "unrelated-ca.crt"))
        with self.assertRaisesRegex(self.psycopg.OperationalError, "certificate verify failed"):
            with self.open_reader(untrusted, self.password, "SELECT 1") as reader:
                next(reader.rows)
        wrong_hostname = replace(spec, host="localhost")
        with self.assertRaisesRegex(self.psycopg.OperationalError, "does not match host name"):
            with self.open_reader(wrong_hostname, self.password, "SELECT 1") as reader:
                next(reader.rows)
        self.assert_reader_disconnected()


if __name__ == "__main__":
    unittest.main()
