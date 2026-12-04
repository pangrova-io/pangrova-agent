"""Run all installed-client tests with two disposable, loopback-only SQL servers."""

import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import unittest

import mysql.connector

from test_postgres_live import create_certificates


def run_tests(directory):
    files = sorted(directory.glob("test_*.py"))
    expected = {"test_mysql_live.py", "test_postgres_live.py"}
    missing = expected.difference(path.name for path in files)
    if missing:
        raise RuntimeError(f"Missing required database tests: {sorted(missing)}")
    suite = unittest.TestSuite()
    for path in files:
        tests = unittest.defaultTestLoader.discover(str(directory), pattern=path.name)
        if tests.countTestCases() == 0:
            raise RuntimeError(f"No tests discovered in {path.name}")
        suite.addTests(tests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return result.wasSuccessful() and not result.skipped


def wait_for_mysql(server, config, log):
    deadline = time.monotonic() + 30
    while True:
        if server.poll() is not None:
            raise RuntimeError(f"MySQL exited during startup:\n{log.read_text()}")
        try:
            connection = mysql.connector.connect(
                host=config["host"], port=config["port"], database=config["database"],
                user=config["user"], password=config["password"], connection_timeout=2,
                ssl_ca=config["ca_file"], ssl_verify_cert=True, ssl_verify_identity=True,
                use_pure=True,
            )
        except mysql.connector.Error:
            if time.monotonic() >= deadline:
                raise RuntimeError("MySQL did not accept the TLS reader within 30 seconds")
            time.sleep(0.2)
            continue
        with connection, connection.cursor() as cursor:
            cursor.execute("SELECT VERSION(), @@version_comment, @@super_read_only")
            version, product, read_only = cursor.fetchone()
            if "MySQL Community Server" not in product or not read_only:
                raise RuntimeError(f"Unexpected fixture server: {version} {product}, read-only={read_only}")
            cursor.execute("SHOW GRANTS")
            grants = [grant for (grant,) in cursor]
            if len(grants) != 2 or not any(grant.startswith("GRANT SELECT ON `agent_fixture`.*") for grant in grants):
                raise RuntimeError("Expected the MySQL fixture user to have only USAGE and schema SELECT")
            if not any(grant.startswith("GRANT USAGE ON *.*") for grant in grants):
                raise RuntimeError("Unexpected global privileges for the MySQL fixture user")
            print(f"Oracle MySQL {version} with verified TLS and a SELECT-only login", flush=True)
            return


def run(mysql_basedir, directory):
    mysql = mysql_basedir / "bin" / "mysqld"
    with tempfile.TemporaryDirectory(prefix="connect-mysql-") as temp:
        root = Path(temp)
        create_certificates(root)
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        password = secrets.token_hex(24)
        seed = root / "seed.sql"
        seed.write_text(
            "ALTER USER 'root'@'localhost' ACCOUNT LOCK;\n"
            "CREATE DATABASE agent_fixture CHARACTER SET utf8mb4;\n"
            "CREATE TABLE agent_fixture.orders(id INT PRIMARY KEY, customer VARCHAR(80) NOT NULL, "
            "amount DECIMAL(12,2) NOT NULL, memo VARCHAR(80));\n"
            "INSERT INTO agent_fixture.orders VALUES (1,'Ada',12.50,NULL),(2,'Lin',9.75,'Tea'),(3,'Chen',20.00,'Coffee');\n"
            f"CREATE USER 'fixture_reader'@'127.0.0.1' IDENTIFIED BY '{password}' REQUIRE SSL;\n"
            "GRANT SELECT ON agent_fixture.* TO 'fixture_reader'@'127.0.0.1';\n"
        )
        seed.chmod(0o600)
        log = root / "mysqld.log"
        args = [str(mysql), "--no-defaults", f"--basedir={mysql_basedir}", f"--datadir={root / 'data'}",
                f"--log-error={log}", "--skip-log-bin", "--mysqlx=OFF", "--secure-file-priv=NULL", "--innodb-buffer-pool-size=8M",
                "--innodb-log-buffer-size=1M", "--key-buffer-size=256K", "--temptable-max-ram=4M",
                "--temptable-max-mmap=0", "--table-open-cache=100", "--thread-cache-size=2",
                "--innodb-read-io-threads=2", "--innodb-write-io-threads=2",
                "--innodb-redo-log-capacity=16M", "--max-connections=12", "--performance-schema=OFF"]
        server_env = {**os.environ, "MALLOC_ARENA_MAX": "1"}
        init = subprocess.run([*args, "--initialize-insecure", "--skip-networking", f"--init-file={seed}"],
                              env=server_env, timeout=90)
        if init.returncode:
            detail = log.read_text().replace(password, "[redacted]") if log.exists() else "No server log"
            raise RuntimeError(f"MySQL initialization failed ({init.returncode}):\n{detail}")
        seed.unlink()
        config = dict(host="127.0.0.1", port=port, database="agent_fixture", user="fixture_reader",
                      password=password, ca_file=str(root / "ca.crt"))
        config_file = root / "reader.json"
        config_file.write_text(json.dumps(config))
        config_file.chmod(0o600)
        server = subprocess.Popen([
            *args, "--bind-address=127.0.0.1", f"--port={port}", "--socket=", f"--pid-file={root / 'mysqld.pid'}",
            "--skip-name-resolve", "--super-read-only=ON", "--require-secure-transport=ON",
            f"--ssl-ca={root / 'ca.crt'}", f"--ssl-cert={root / 'server.crt'}", f"--ssl-key={root / 'server.key'}",
        ], env=server_env)
        try:
            wait_for_mysql(server, config, log)
            os.environ["PANGROVA_MYSQL_TEST_CONFIG"] = str(config_file)
            return run_tests(directory)
        finally:
            if server.poll() is None:
                server.terminate()
                try:
                    server.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bindir", required=True, type=Path)
    parser.add_argument("--mysql-basedir", required=True, type=Path)
    args = parser.parse_args()
    os.environ.update(PANGROVA_REQUIRE_PG_LIVE="1", PANGROVA_TEST_PG_TLS="1",
                      PANGROVA_TEST_PG_BINDIR=str(args.pg_bindir.resolve()))
    sys.exit(0 if run(args.mysql_basedir.resolve(), Path(__file__).resolve().parent) else 1)
