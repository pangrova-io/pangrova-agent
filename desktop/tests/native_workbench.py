"""Drive the built Tauri Workbench against run_postgres_fixture.py's TLS database."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shlex
import signal
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

from selenium import webdriver
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.options import ArgOptions
from selenium.webdriver.support.ui import WebDriverWait


def fixture_launcher(directory, binary, reader):
    # WebKitWebDriver launches this wrapper. Only the test host consumes the
    # private profile on stdin; its password never appears in capabilities or argv.
    profile = directory / "profile.json"
    with open(profile, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as stream:
        json.dump({key: reader[key] for key in ("host", "port", "database", "user", "password")}
                  | {"caFile": reader["ca_file"]}, stream)
        stream.write("\n")
    wrapper = directory / "launch-workbench"
    wrapper.write_text(
        f"#!/bin/sh\nexec {shlex.quote(str(binary))} --profile-stdin < {shlex.quote(str(profile))}\n",
        encoding="utf-8",
    )
    wrapper.chmod(0o700)
    return wrapper


@contextmanager
def desktop_session(wrapper):
    with socket.socket() as public, socket.socket() as native:
        public.bind(("127.0.0.1", 0))
        native.bind(("127.0.0.1", 0))
        port, native_port = public.getsockname()[1], native.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    opener = build_opener(ProxyHandler({}))
    # The observer's credentials belong only to psql. The host receives its
    # reader profile via the wrapper and must work without any database env.
    env = {k: v for k, v in os.environ.items() if not k.startswith(("PG", "PANGROVA_PG_"))}
    driver = subprocess.Popen(
        ["tauri-driver", "--port", str(port), "--native-port", str(native_port)],
        env=env, start_new_session=True,
    )
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if driver.poll() is not None:
                raise RuntimeError(f"tauri-driver exited with {driver.returncode}")
            try:
                with opener.open(f"{url}/status", timeout=1) as response:
                    if json.load(response)["value"]["ready"]:
                        break
            # The proxy may already listen while its native driver is starting.
            # During that interval hyper can close the request without an HTTP response.
            except (URLError, ConnectionError, TimeoutError):
                pass
            time.sleep(0.1)
        else:
            raise TimeoutError("WebKitWebDriver did not become ready")
        options = ArgOptions()
        options.ignore_local_proxy_environment_variables()
        options.set_capability("tauri:options", {"application": str(wrapper), "args": []})
        with webdriver.Remote(command_executor=url, options=options) as browser:
            yield browser
    finally:
        if driver.poll() is None:
            os.killpg(driver.pid, signal.SIGTERM)
            try:
                driver.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(driver.pid, signal.SIGKILL)
                driver.wait()


def db_value(reader, sql, *, as_reader=False):
    env = dict(os.environ, PGAPPNAME="studio-gui-test-observer")
    if as_reader:
        # PostgreSQL shows the wait event to another session of the same role.
        env.update(PGUSER=reader["user"], PGPASSWORD=reader["password"])
    result = subprocess.run(
        [reader["psql"], "-XAtw", "--set=ON_ERROR_STOP=1", "-c", sql],
        env=env, text=True, capture_output=True, check=True, timeout=5,
    )
    return result.stdout.strip()


def run_test(ui, reader):
    wait = WebDriverWait(ui, 12)
    main = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, 'main[aria-label="Native SQL Workbench"]'))

    def element(selector):
        return main.find_element(By.CSS_SELECTOR, selector)

    def state():
        return element('[role="status"][aria-label="Query status"]').get_attribute("data-state")

    def run_sql(sql):
        editor = element('[contenteditable="true"][aria-label="SQL editor"]')
        # Xvfb has no window manager. Focus the actual native window before
        # pasting through the same GTK clipboard/CodeMirror path a user uses.
        subprocess.run(["xdotool", "search", "--onlyvisible", "--name", "Pangrova Studio",
                        "windowfocus", "--sync"], check=True, timeout=5)
        editor.click()
        subprocess.run(["xclip", "-selection", "clipboard", "-in"], input=sql,
                       text=True, check=True, timeout=5,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["xdotool", "key", "--clearmodifiers", "ctrl+a", "ctrl+v"],
                       check=True, timeout=5)
        run = element('button[aria-label="Run query"]')
        try:
            wait.until(lambda _: editor.get_property("textContent") == sql and run.is_enabled())
        except TimeoutException as exc:
            raise AssertionError(
                f"CodeMirror paste did not settle: expectedLength={len(sql)}, "
                f"actualLength={len(editor.get_property('textContent') or '')}, "
                f"runEnabled={run.is_enabled()}, status={state()}"
            ) from exc
        run.click()

    def finished():
        try:
            wait.until(lambda _: state() in ("finished", "failed", "cancelled"))
        except TimeoutException as exc:
            sessions = db_value(reader, "SELECT count(*) FROM pg_stat_activity WHERE usename = 'fixture_reader'")
            raise AssertionError(f"Run did not finish: UI status={state()}, reader backends={sessions}") from exc
        assert state() == "finished", main.text

    def no_reader():
        WebDriverWait(ui, 5).until(lambda _: db_value(reader,
            "SELECT count(*) FROM pg_stat_activity WHERE usename = 'fixture_reader'") == "0",
            "PostgreSQL still reports a fixture_reader backend")

    target = f"{reader['user']}@{reader['host']}:{reader['port']}/{reader['database']}"
    wait.until(lambda _: target in element('[aria-label="Connection target"]').text)
    table = 'table[aria-label="Query result rows"]'

    run_sql("SELECT current_user::text AS login, current_setting('transaction_read_only') AS read_only, "
            "ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()")
    finished()
    session_cells = main.find_elements(By.CSS_SELECTOR, f"{table} tbody td")
    session_values = [cell.text for cell in session_cells]
    if session_values != [reader["user"], "on", "true"]:
        fixture_grid = element(table)
        diagnostics = ui.execute_script("""
            const grid = arguments[0];
            const cells = [...grid.querySelectorAll("tbody td")];
            const bounds = element => {
                const r = element.getBoundingClientRect();
                return [r.x, r.y, r.width, r.height];
            };
            return { rows: grid.tBodies[0].rows.length,
                     body: bounds(grid.closest(".results-panel__body")), grid: bounds(grid),
                     cells: cells.map(c => [c.textContent, c.innerText, bounds(c)]) };
        """, fixture_grid)
        raise AssertionError(f"Fixture session grid: displayed={session_values!r}, DOM={diagnostics!r}")
    no_reader()
    print("PASS: the GUI connection reports fixture_reader, read-only transaction and TLS.", flush=True)

    run_sql("SELECT id AS repeated, 9007199254740993::bigint AS repeated, note AS value "
            "FROM public.sales ORDER BY id")
    finished()
    headers = main.find_elements(By.CSS_SELECTOR, f"{table} thead th")
    assert [header.text for header in headers] == ["repeated", "repeated", "value"]
    rows = main.find_elements(By.CSS_SELECTOR, f"{table} tbody tr")
    assert [[cell.text for cell in row.find_elements(By.TAG_NAME, "td")] for row in rows] == [
        ["1", "9007199254740993", "NULL"], ["2", "9007199254740993", "paid"],
    ]
    no_reader()
    print("PASS: TLS business query; duplicate column order, bigint and SQL NULL preserved.", flush=True)

    run_sql("SELECT i FROM generate_series(1, 501) AS s(i) ORDER BY i")
    finished()
    wait.until(lambda _: "Truncated preview" in main.text)
    cells = main.find_elements(By.CSS_SELECTOR, f"{table} tbody tr td")
    assert len(cells) == 500 and cells[0].text == "1" and cells[-1].text == "500"
    no_reader()
    print("PASS: the native 500-row cap is visible and the reader backend closed.", flush=True)

    run_sql("SELECT 1 AS desktop_cancel_probe FROM pg_sleep(25)")
    # Only click Cancel after a separate connection has seen this query sleeping.
    WebDriverWait(ui, 7).until(lambda _: db_value(reader, """
        SELECT count(*) FROM pg_stat_activity WHERE usename = current_user
          AND pid <> pg_backend_pid() AND state = 'active' AND wait_event = 'PgSleep'
          AND query LIKE '%desktop_cancel_probe%'
    """, as_reader=True) == "1", "PostgreSQL did not observe the executing GUI query")
    assert state() == "running"
    element('button[aria-label="Cancel query"]').click()
    WebDriverWait(ui, 5).until(lambda _: state() == "cancelled", "The UI did not settle after cancelling")
    no_reader()
    print("PASS: cancellation removed the live reader backend while the WebView stayed open.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("application", type=Path)
    args = parser.parse_args()
    binary = args.application.resolve(strict=True)
    reader = json.loads(Path(os.environ["PANGROVA_PG_TEST_CONFIG"]).read_text())
    if (reader["host"] != "127.0.0.1" or os.environ.get("PGHOST") != reader["host"]
            or os.environ.get("PGPORT") != str(reader["port"])):
        raise ValueError("Run this test inside the disposable loopback PostgreSQL fixture")
    with tempfile.TemporaryDirectory(prefix="studio-webdriver-") as temp:
        launcher = fixture_launcher(Path(temp), binary, reader)
        with desktop_session(launcher) as browser:
            run_test(browser, reader)


if __name__ == "__main__":
    main()
