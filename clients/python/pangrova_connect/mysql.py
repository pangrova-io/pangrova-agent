"""A single read-only result stream backed by Oracle Connector/Python."""

from collections.abc import Iterator
from contextlib import closing, contextmanager

from .model import ConnectionSpec, ResultReader


@contextmanager
def open_reader(spec: ConnectionSpec, password: str, sql: str) -> Iterator[ResultReader]:
    from mysql.connector import MySQLConnection
    from mysql.connector.constants import ClientFlag

    verify = spec.tls == "verify-full"
    # Own the connection before authentication so setup failures also close it.
    with MySQLConnection() as connection:
        connection.connect(
            host=spec.host,
            port=spec.port,
            database=spec.database,
            user=spec.user,
            password=password,
            ssl_disabled=not verify,
            ssl_verify_cert=verify,
            ssl_verify_identity=verify,
            ssl_ca=spec.ca_file,
            connection_timeout=spec.connect_timeout,
            read_timeout=spec.query_timeout,
            write_timeout=spec.query_timeout,
            allow_local_infile=False,
            client_flags=[-ClientFlag.MULTI_STATEMENTS],
            consume_results=False,
        )
        with connection.cursor() as setup:
            setup.execute(
                "SET SESSION transaction_read_only = ON, max_execution_time = %s",
                (spec.query_timeout * 1000,),
            )
        connection.start_transaction()

        # The server accepts a single statement because MULTI_STATEMENTS is disabled.
        # Closing the private connection discards unread rows without fetching them.
        cursor = connection.cursor(buffered=False)
        cursor.execute(sql)
        if cursor.description is None:
            raise ValueError("The MySQL query must return a result set.")
        columns = tuple(column[0] for column in cursor.description)
        with closing((row for row in cursor)) as rows:
            yield ResultReader(columns, rows)
