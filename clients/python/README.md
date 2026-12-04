# Pangrova Connect

Pangrova Connect is a local read-only SQL client. Install the PostgreSQL and MySQL drivers from the repository root in a Python 3.10+ virtual environment.

```sh
python -m pip install './clients/python[postgresql,mysql]'
pangrova-connect postgresql --host db.example.org --database analytics --user analyst --sql 'SELECT 1'
pangrova-connect mysql --host db.example.org --database analytics --user analyst --sql 'SELECT 1'
```

The command prompts for the database password. Use a database identity granted only the required read privileges. Configure the trust chain with `--ca-file` for a private CA. For an isolated local test instance only, select a numeric loopback address and `--tls disable`. For automation, supply one password line using `--password-stdin`.

Output is JSON Lines with an ordered header, positional rows and a terminal summary. By default the preview contains at most 100 rows and 1 MiB of serialized row records. Override these with `--max-rows` and `--max-bytes`. A true `truncated` value means more data existed than the preview could return. Check the exit code as well as the final summary. An error can follow already delivered rows.

Additional databases can supply a locally installed reader via the Python entry-point group described in [the driver contract](CONNECT.md#additional-drivers).

For a native row iterator, use the context manager directly. The driver releases the connection when the context exits, including after an early break.

```python
from getpass import getpass
from pangrova_connect import ConnectionSpec, open_reader

config = ConnectionSpec("postgresql", "db.example.org", 5432, "analytics", "analyst")
with open_reader(config, getpass(), "SELECT 1") as result:
    print(result.columns)
    print(next(result.rows))
```

See [the connection and result contract](CONNECT.md) for the boundary between this client, the browser prototype and the planned native desktop host.
