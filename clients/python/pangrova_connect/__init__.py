from contextlib import AbstractContextManager
from importlib.metadata import entry_points

from .model import ConnectionSpec, ResultReader


class DriverUnavailable(ValueError):
    """The chosen local driver is missing or ambiguous."""


def open_reader(spec: ConnectionSpec, password: str, sql: str) -> AbstractContextManager[ResultReader]:
    """Open one read-only query using the selected local driver."""
    if not sql.strip():
        raise ValueError("A query is required.")
    if spec.engine == "postgresql":
        from .postgres import open_reader as open_driver_reader
    elif spec.engine == "mysql":
        from .mysql import open_reader as open_driver_reader
    else:
        drivers = tuple(entry_points(group="pangrova_connect.readers", name=spec.engine))
        if len(drivers) != 1:
            raise DriverUnavailable(f"Expected one installed reader for {spec.engine}, found {len(drivers)}.")
        open_driver_reader = drivers[0].load()
    return open_driver_reader(spec, password, sql)


__all__ = ["ConnectionSpec", "DriverUnavailable", "ResultReader", "open_reader"]
