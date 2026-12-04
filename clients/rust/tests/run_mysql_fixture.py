"""Run a test command against a private Oracle MySQL 8.4 TLS instance."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time

from run_postgres_fixture import make_certificates


def private_file(path, content):
    with open(path, "x", encoding="utf-8", opener=lambda name, flags: os.open(name, flags, 0o600)) as target:
        target.write(content)


def mysql_query(mysql, defaults, sql):
    return subprocess.run(
        [mysql, f"--defaults-file={defaults}", "--no-login-paths", "--batch",
         "--skip-column-names", "--connect-timeout=2", "--execute", sql],
        capture_output=True, text=True, timeout=5,
    )


@contextmanager
def fixture(basedir, server_library_dir):
    mysql = basedir / "bin" / "mysql"
    server_env = dict(os.environ, MALLOC_ARENA_MAX="1")
    if server_library_dir:
        existing = server_env.get("LD_LIBRARY_PATH")
        server_env["LD_LIBRARY_PATH"] = os.pathsep.join(filter(None, [str(server_library_dir), existing]))

    with tempfile.TemporaryDirectory(prefix="native-mysql-") as tmp:
        root = Path(tmp)
        make_certificates(root)
        password = secrets.token_hex(24)
        seed = root / "seed.sql"
        private_file(seed, f"""ALTER USER 'root'@'localhost' ACCOUNT LOCK;
CREATE DATABASE agent_fixture CHARACTER SET utf8mb4;
SET SESSION time_zone = '+00:00';
CREATE TABLE agent_fixture.orders(id INT PRIMARY KEY, customer VARCHAR(80) NOT NULL, amount DECIMAL(12,2) NOT NULL, memo VARCHAR(80), booked_at TIMESTAMP(3) NULL);
INSERT INTO agent_fixture.orders VALUES (1,'Ada',12.50,NULL,'2024-02-29 01:02:03.400'),(2,'Lin',9.75,'Tea',NULL),(3,'Chen',20.00,'Coffee',NULL);
CREATE USER 'fixture_reader'@'127.0.0.1' IDENTIFIED BY '{password}' REQUIRE SSL;
GRANT SELECT ON agent_fixture.orders TO 'fixture_reader'@'127.0.0.1';
""")
        log = root / "mysql.log"
        args = [
            basedir / "bin" / "mysqld", "--no-defaults", f"--basedir={basedir}", f"--datadir={root / 'data'}",
            f"--log-error={log}", "--skip-log-bin", "--mysqlx=OFF", "--secure-file-priv=NULL",
            "--innodb-buffer-pool-size=8M", "--innodb-log-buffer-size=1M", "--key-buffer-size=256K",
            "--temptable-max-ram=4M", "--temptable-max-mmap=0", "--table-open-cache=100", "--thread-cache-size=2",
            "--innodb-read-io-threads=2", "--innodb-write-io-threads=2", "--innodb-redo-log-capacity=16M",
            "--max-connections=12", "--performance-schema=OFF",
        ]
        result = subprocess.run([*args, "--initialize-insecure", "--skip-networking", f"--init-file={seed}"],
                                env=server_env, timeout=90, capture_output=True, text=True)
        if result.returncode:
            detail = log.read_text() if log.exists() else result.stderr
            raise RuntimeError(f"MySQL initialization failed: {detail.replace(password, '[redacted]')}")
        seed.unlink()
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        ca = root / "ca.crt"
        defaults = root / "reader.cnf"
        private_file(defaults, f"""[client]
protocol=tcp
host=127.0.0.1
port={port}
database=agent_fixture
user=fixture_reader
password={password}
ssl-mode=VERIFY_IDENTITY
ssl-ca={json.dumps(str(ca))}
""")
        config = root / "reader.json"
        private_file(config, json.dumps(dict(
            host="127.0.0.1", port=port, database="agent_fixture", user="fixture_reader", password=password,
            ca_file=str(ca), wrong_ca_file=str(root / "unrelated-ca.crt"), mysql=str(mysql),
            mysql_defaults_file=str(defaults),
        )))
        server = subprocess.Popen([
            *args, "--bind-address=127.0.0.1", f"--port={port}", "--socket=", f"--pid-file={root / 'server.pid'}",
            "--skip-name-resolve", "--super-read-only=ON", "--require-secure-transport=ON",
            f"--ssl-ca={ca}", f"--ssl-cert={root / 'server.crt'}", f"--ssl-key={root / 'server.key'}",
        ], env=server_env)
        try:
            deadline = time.monotonic() + 30
            while True:
                if server.poll() is not None:
                    detail = log.read_text().replace(password, "[redacted]")
                    raise RuntimeError(f"MySQL exited during startup ({server.returncode}): {detail}")
                state = mysql_query(mysql, defaults, "SELECT VERSION(), @@version_comment, @@super_read_only, CURRENT_USER()")
                if state.returncode == 0:
                    break
                if time.monotonic() >= deadline:
                    raise RuntimeError(f"Verified TLS reader did not connect: {state.stderr.strip()}")
                time.sleep(0.2)
            version, product, readonly, identity = state.stdout.strip().split("\t")
            if (not version.startswith("8.4.") or "MySQL Community Server" not in product
                    or readonly != "1" or identity != "fixture_reader@127.0.0.1"):
                raise RuntimeError(f"Unexpected fixture server or account: {state.stdout.strip()}")
            grants = mysql_query(mysql, defaults, "SHOW GRANTS")
            grants.check_returncode()
            actual = grants.stdout.splitlines()
            if (len(actual) != 2 or not any(row.startswith("GRANT USAGE ON *.* TO ") for row in actual)
                    or not any(row.startswith("GRANT SELECT ON `agent_fixture`.`orders` TO ") for row in actual)):
                raise RuntimeError(f"Unexpected reader privileges: {actual}")
            print(f"Oracle MySQL {version}, verified TLS, SELECT on agent_fixture.orders.", flush=True)
            yield dict(os.environ, PANGROVA_MYSQL_TEST_CONFIG=str(config))
            if server.poll() is not None:
                raise RuntimeError(f"MySQL exited before fixture cleanup ({server.returncode})")
        finally:
            if server.poll() is None:
                server.terminate()
                try:
                    server.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
                    raise RuntimeError("MySQL did not shut down within 20 seconds") from None
            if server.returncode != 0:
                raise RuntimeError(f"MySQL fixture exited with status {server.returncode}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mysql-basedir", required=True, type=Path)
    parser.add_argument("--server-library-dir", type=Path, help="Private native library directory for mysqld")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="-- followed by the test command")
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("A test command is required.")
    with fixture(args.mysql_basedir.resolve(), args.server_library_dir) as env:
        return subprocess.run(command, env=env).returncode


if __name__ == "__main__":
    raise SystemExit(main())
