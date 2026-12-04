import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from pangrova_connect import ConnectionSpec, DriverUnavailable, ResultReader, open_reader


@contextmanager
def read_sample(spec, password, sql):
    yield ResultReader(("example",), iter([(1,)]))


class LocalDriverTests(unittest.TestCase):
    def test_loads_a_single_selected_installed_entry_point(self):
        spec = ConnectionSpec("warehouse", "db.example.org", 7500, "db", "reader")
        with tempfile.TemporaryDirectory() as directory:
            metadata = Path(directory) / "fixture-1.dist-info"
            metadata.mkdir()
            (metadata / "METADATA").write_text("Name: fixture\nVersion: 1\n")
            (metadata / "entry_points.txt").write_text("[pangrova_connect.readers]\nwarehouse = test_driver:read_sample\n")
            import sys
            with patch.object(sys, "path", [directory, *sys.path]):
                with open_reader(spec, "", "SELECT 1") as result:
                    self.assertEqual(list(result.rows), [(1,)])

    def test_unregistered_driver_is_reported(self):
        spec = ConnectionSpec("missing_reader", "db.example.org", 7500, "db", "reader")
        with self.assertRaises(DriverUnavailable):
            open_reader(spec, "", "SELECT 1")
