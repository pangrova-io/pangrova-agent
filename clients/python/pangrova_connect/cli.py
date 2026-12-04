import argparse
import base64
import getpass
import json
import math
import sys
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import BinaryIO
from uuid import UUID

from . import ConnectionSpec, DriverUnavailable, ResultReader, open_reader


def json_value(value):
    if value is None or isinstance(value, (str, bool)):
        return value
    if isinstance(value, int):
        return value if abs(value) <= 2**53 - 1 else str(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, (Decimal, UUID, timedelta)):
        return str(value)
    if isinstance(value, (date, datetime, time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"base64": base64.b64encode(value).decode("ascii")}
    if isinstance(value, (list, tuple)):
        return [json_value(item) for item in value]
    if isinstance(value, dict):
        return {key: json_value(item) for key, item in value.items()}
    raise TypeError("Unsupported database value type.")


def record(data: dict) -> bytes:
    return (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")


def write_preview(reader: ResultReader, output: BinaryIO, max_rows: int, max_bytes: int) -> dict:
    output.write(record({"columns": reader.columns}))
    count = 0
    used = 0
    truncated = False
    for row in reader.rows:
        if count == max_rows:
            truncated = True
            break
        data = record({"row": json_value(row)})
        if len(data) > max_bytes - used:
            truncated = True
            break
        output.write(data)
        count += 1
        used += len(data)
    return {"rows": count, "row_bytes": used, "truncated": truncated}


def parser() -> argparse.ArgumentParser:
    command = argparse.ArgumentParser(description="Open a local read-only database query and stream a bounded JSONL preview.")
    command.add_argument("engine", help="postgresql, mysql, or an installed Connect reader")
    command.add_argument("--host", required=True)
    command.add_argument("--port", type=int)
    command.add_argument("--database", required=True)
    command.add_argument("--user", required=True)
    command.add_argument("--tls", choices=["verify-full", "disable"], default="verify-full")
    command.add_argument("--ca-file")
    command.add_argument("--connect-timeout", type=int, default=5, metavar="SECONDS")
    command.add_argument("--query-timeout", type=int, default=30, metavar="SECONDS")
    command.add_argument("--sql", required=True, help="One read-only, row-returning SQL statement.")
    command.add_argument("--max-rows", type=int, default=100)
    command.add_argument("--max-bytes", type=int, default=1024 * 1024, help="Maximum UTF-8 bytes of emitted row records.")
    command.add_argument("--password-stdin", action="store_true", help="Read the password from one line of standard input.")
    return command


def main(argv=None) -> int:
    command = parser()
    args = command.parse_args(argv)
    if not args.sql.strip():
        command.error("A query is required.")
    if not 1 <= args.max_rows <= 10_000 or not 1 <= args.max_bytes <= 64 * 1024 * 1024:
        command.error("Choose 1–10000 rows and 1–67108864 row bytes.")
    port = args.port if args.port is not None else {"postgresql": 5432, "mysql": 3306}.get(args.engine)
    if port is None:
        command.error("Specify --port for an installed reader.")
    try:
        spec = ConnectionSpec(args.engine, args.host, port,
                              args.database, args.user, args.tls, args.ca_file, args.connect_timeout, args.query_timeout)
    except ValueError as exc:
        command.error(str(exc))
    try:
        if args.password_stdin:
            line = sys.stdin.readline()
            if not line:
                command.error("Expected one password line on standard input.")
            password = line.removesuffix("\n").removesuffix("\r")
        elif sys.stdin.isatty():
            password = getpass.getpass("Database password: ")
        else:
            command.error("Use a terminal password prompt or --password-stdin.")
        with open_reader(spec, password, args.sql) as reader:
            summary = write_preview(reader, sys.stdout.buffer, args.max_rows, args.max_bytes)
        sys.stdout.buffer.write(record(summary))
        sys.stdout.buffer.flush()
    except DriverUnavailable as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except ModuleNotFoundError as exc:
        if exc.name in {"psycopg", "mysql", "mysql.connector"}:
            print(f"Install pangrova-connect[{args.engine}] to enable this driver.", file=sys.stderr)
        else:
            print("The installed client or driver is incomplete.", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Query interrupted.", file=sys.stderr)
        return 130
    except BrokenPipeError:
        return 1
    except Exception as exc:
        # Driver messages may echo submitted SQL, connection details or values.
        state = getattr(exc, "sqlstate", None)
        suffix = f" (SQLSTATE {state})" if isinstance(state, str) and len(state) == 5 and state.isalnum() else ""
        print(f"Database query failed: {type(exc).__name__}{suffix}.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
