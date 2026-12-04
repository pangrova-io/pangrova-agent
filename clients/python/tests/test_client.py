import io
import json
import unittest
from datetime import datetime, timezone
from decimal import Decimal

from pangrova_connect.cli import main, record, write_preview
from pangrova_connect.model import ConnectionSpec, ResultReader


class ConnectionTests(unittest.TestCase):
    def test_tls_defaults_and_loopback(self):
        def spec(host, **options):
            return ConnectionSpec("postgresql", host, 5432, "demo", "reader", **options)
        self.assertEqual(spec("db.example.org").tls, "verify-full")
        for host in ("127.0.0.1", "::1"):
            self.assertEqual(spec(host, tls="disable").host, host)
        for host in ("db.example.org", "localhost"):
            with self.assertRaises(ValueError):
                spec(host, tls="disable")
        for host in ("/tmp/database", "a,b", "https://db.example.org", " host"):
            with self.assertRaises(ValueError):
                spec(host)
        with self.assertRaises(ValueError):
            spec("127.0.0.1", tls="disable", ca_file="cert.pem")


class PreviewTests(unittest.TestCase):
    def preview(self, rows, limit=10, budget=256):
        output = io.BytesIO()
        summary = write_preview(ResultReader(("v", "v"), iter(rows)), output, limit, budget)
        output.write(record(summary))
        return [json.loads(line) for line in output.getvalue().splitlines()]

    def test_positional_rows_keep_types_and_duplicate_names(self):
        data = [(None, 0), (Decimal("10.250"), 2**63 - 1),
                (b"\x00\xff", datetime(2025, 1, 2, tzinfo=timezone.utc))]
        result = self.preview(data)
        self.assertEqual(result[0], {"columns": ["v", "v"]})
        self.assertEqual([r["row"] for r in result[1:-1]],
                         [[None, 0], ["10.250", "9223372036854775807"],
                          [{"base64": "AP8="}, "2025-01-02T00:00:00+00:00"]])
        self.assertFalse(result[-1]["truncated"])

    def test_empty_exact_and_truncated_results(self):
        self.assertEqual(self.preview([])[-1], {"rows": 0, "row_bytes": 0, "truncated": False})
        self.assertFalse(self.preview([(1, 2)], limit=1)[-1]["truncated"])
        rows = iter([(1, 2), (3, 4), (5, 6)])
        self.assertTrue(self.preview(rows, limit=1)[-1]["truncated"])
        self.assertEqual(next(rows), (5, 6))

    def test_budget_counts_utf8_row_records_before_writing(self):
        size = len('{"row":["湖","仓"]}\n'.encode("utf-8"))
        self.assertEqual(self.preview([("湖", "仓")], budget=size)[-1],
                         {"rows": 1, "row_bytes": size, "truncated": False})
        self.assertEqual(self.preview([("湖", "仓")], budget=size-1)[-1],
                         {"rows": 0, "row_bytes": 0, "truncated": True})

    def test_stream_error_has_no_success_summary(self):
        def interrupted():
            yield (1, 2)
            raise RuntimeError()
        output = io.BytesIO()
        with self.assertRaises(RuntimeError):
            write_preview(ResultReader(("a", "b"), interrupted()), output, 10, 256)
        self.assertEqual(len(output.getvalue().splitlines()), 2)

    def test_cli_omits_success_summary_if_connection_cleanup_fails(self):
        from contextlib import contextmanager, redirect_stderr, redirect_stdout
        from unittest.mock import patch

        @contextmanager
        def cleanup_error(*args):
            yield ResultReader(("v",), iter([(1,)]))
            raise OSError("connection cleanup failed")

        output = io.TextIOWrapper(io.BytesIO())
        args = ["mysql", "--host", "127.0.0.1", "--database", "demo", "--user", "reader",
                "--password-stdin", "--sql", "SELECT 1"]
        with patch("pangrova_connect.cli.open_reader", cleanup_error), patch("sys.stdin", io.StringIO("example\n")):
            with redirect_stdout(output), redirect_stderr(io.StringIO()):
                self.assertEqual(main(args), 1)
        self.assertEqual([json.loads(line) for line in output.buffer.getvalue().splitlines()],
                         [{"columns": ["v"]}, {"row": [1]}])
