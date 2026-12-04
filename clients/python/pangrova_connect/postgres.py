"""PostgreSQL reader for a single explicitly requested query."""

from collections.abc import Iterator
from contextlib import closing, contextmanager

import psycopg

from .model import ConnectionSpec, ResultReader


@contextmanager
def open_reader(spec: ConnectionSpec, password: str, sql: str) -> Iterator[ResultReader]:
    # The validated plaintext mode is restricted to a numeric loopback address.
    # Set hostaddr too so the connection goes to that same address.
    with psycopg.connect(
        host=spec.host,
        hostaddr=spec.host if spec.tls == "disable" else None,
        port=spec.port,
        dbname=spec.database,
        user=spec.user,
        password=password,
        sslmode=spec.tls,
        sslrootcert=(spec.ca_file or "system") if spec.tls == "verify-full" else None,
        gssencmode="disable",
        connect_timeout=spec.connect_timeout,
        options=f"-c statement_timeout={spec.query_timeout * 1000}",
        application_name="pangrova-connect",
    ) as connection:
        connection.read_only = True
        with connection.transaction(force_rollback=True):
            with connection.cursor(name="pangrova_result", scrollable=False) as cursor:
                cursor.itersize = 128
                cursor.execute(sql)
                columns = tuple(column.name for column in (cursor.description or ()))
                # Drop any unread buffered rows when the consumer stops early.
                with closing((row for row in cursor)) as rows:
                    yield ResultReader(columns=columns, rows=rows)
