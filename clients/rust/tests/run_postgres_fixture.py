"""Run a test command with a disposable, authenticated PostgreSQL TLS fixture."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile


def make_certificates(directory):
    def openssl(*args):
        subprocess.run(["openssl", *args], cwd=directory, capture_output=True, check=True, timeout=30)

    for name in ("ca", "unrelated-ca"):
        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-subj", f"/CN=Native test {name}", "-addext", "basicConstraints=critical,CA:TRUE",
                "-keyout", f"{name}.key", "-out", f"{name}.crt")
    openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=loopback",
            "-keyout", "server.key", "-out", "server.csr")
    (directory / "server.key").chmod(0o600)
    (directory / "server.ext").write_text(
        "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n", encoding="utf-8"
    )
    openssl("x509", "-req", "-in", "server.csr", "-CA", "ca.crt", "-CAkey", "ca.key",
            "-CAcreateserial", "-out", "server.crt", "-days", "1", "-extfile", "server.ext")


def psql_query(psql, env, sql):
    result = subprocess.run([psql, "-XAtw", "--set=ON_ERROR_STOP=1"], input=sql, text=True,
                            capture_output=True, env=env, timeout=10)
    if result.returncode:
        # Input can contain generated login passwords. Keep it out of diagnostics.
        raise RuntimeError(f"Fixture psql operation failed with status {result.returncode}")
    return result.stdout.strip()


@contextmanager
def fixture(bindir, psql):
    base_env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="native-pg-") as temp:
        root = Path(temp)
        data = root / "data"
        admin_pw = secrets.token_hex(24)
        pwfile = root / "init-password"
        pwfile.write_text(admin_pw + "\n", encoding="utf-8")
        pwfile.chmod(0o600)
        subprocess.run([bindir / "initdb", "-D", data, "-U", "fixture_admin", "--auth=scram-sha-256",
                        "--encoding=UTF8", "--no-locale", "--no-sync", f"--pwfile={pwfile}"],
                       env=base_env, check=True, capture_output=True, timeout=60)
        pwfile.unlink()
        make_certificates(data)
        with socket.socket() as port_socket:
            port_socket.bind(("127.0.0.1", 0))
            port = port_socket.getsockname()[1]
        with (data / "postgresql.conf").open("a", encoding="utf-8") as config:
            config.write("\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\n")
            config.write(f"port = {port}\nssl = on\nssl_min_protocol_version = 'TLSv1.2'\n")
            config.write("max_connections = 12\nshared_buffers = '8MB'\n")
        (data / "pg_hba.conf").write_text("hostssl all all 127.0.0.1/32 scram-sha-256\n", encoding="utf-8")
        control = [bindir / "pg_ctl", "-D", data, "-w", "-t", "20"]
        try:
            subprocess.run([*control, "-l", root / "postgres.log", "start"],
                           env=base_env, check=True, timeout=25)
            pg_env = dict(base_env, PGHOST="127.0.0.1", PGPORT=str(port), PGDATABASE="postgres",
                          PGSSLMODE="verify-full", PGSSLROOTCERT=str(data / "ca.crt"), PGCONNECT_TIMEOUT="5")
            admin_env = dict(pg_env, PGUSER="fixture_admin", PGPASSWORD=admin_pw)
            reader_pw, observer_pw = secrets.token_hex(24), secrets.token_hex(24)
            psql_query(psql, admin_env, f"""
                CREATE ROLE fixture_reader LOGIN PASSWORD '{reader_pw}';
                CREATE ROLE fixture_observer LOGIN PASSWORD '{observer_pw}';
                REVOKE ALL ON DATABASE postgres FROM PUBLIC;
                GRANT CONNECT ON DATABASE postgres TO fixture_reader, fixture_observer;
                REVOKE ALL ON SCHEMA public FROM PUBLIC;
                GRANT USAGE ON SCHEMA public TO fixture_reader;
                CREATE TABLE public.sales (id bigint PRIMARY KEY, amount numeric(12,2), sold_on date, note text);
                INSERT INTO public.sales VALUES (1, 12.34, '2026-01-10', NULL), (2, 90.00, '2026-01-11', 'paid');
                GRANT SELECT ON public.sales TO fixture_reader;
            """)
            reader_env = dict(pg_env, PGUSER="fixture_reader", PGPASSWORD=reader_pw)
            state = psql_query(psql, reader_env, """
                SELECT current_user, ssl, has_table_privilege(current_user, 'public.sales', 'SELECT'),
                       has_table_privilege(current_user, 'public.sales', 'INSERT')
                FROM pg_stat_ssl WHERE pid = pg_backend_pid();
            """)
            if state != "fixture_reader|t|t|f":
                raise RuntimeError(f"Unexpected reader identity, TLS or grants: {state}")
            reader = dict(host="127.0.0.1", port=port, database="postgres", user="fixture_reader",
                          password=reader_pw, ca_file=str(data / "ca.crt"),
                          wrong_ca_file=str(data / "unrelated-ca.crt"), psql=str(psql))
            reader_path = root / "reader.json"
            reader_path.write_text(json.dumps(reader), encoding="utf-8")
            reader_path.chmod(0o600)
            version = psql_query(psql, admin_env, "SHOW server_version;")
            print(f"PostgreSQL {version} ready with verified TLS and a SELECT-only reader.", flush=True)
            observer_env = dict(pg_env, PGUSER="fixture_observer", PGPASSWORD=observer_pw,
                                PANGROVA_PG_TEST_CONFIG=str(reader_path))
            yield observer_env
        finally:
            if (data / "postmaster.pid").exists():
                subprocess.run([*control, "-m", "fast", "stop"], env=base_env, check=True, timeout=25)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bindir", required=True, type=Path)
    parser.add_argument("--psql", type=Path, help="psql executable (defaults to the PostgreSQL bin directory)")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="-- followed by the test command")
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("A test command is required.")
    bindir = args.pg_bindir.resolve()
    psql = (args.psql or bindir / "psql").resolve()
    with fixture(bindir, psql) as env:
        return subprocess.run(command, env=env).returncode


if __name__ == "__main__":
    raise SystemExit(main())
