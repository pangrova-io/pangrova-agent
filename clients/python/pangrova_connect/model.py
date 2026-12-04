import re
from dataclasses import dataclass
from ipaddress import ip_address
from typing import Iterator


@dataclass(frozen=True)
class ConnectionSpec:
    engine: str
    host: str
    port: int
    database: str
    user: str
    tls: str = "verify-full"
    ca_file: str | None = None
    connect_timeout: int = 5
    query_timeout: int = 30

    def __post_init__(self) -> None:
        if not isinstance(self.engine, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,63}", self.engine):
            raise ValueError("Use a lowercase driver name.")
        if not all(isinstance(s, str) and s.strip() for s in (self.host, self.database, self.user)):
            raise ValueError("Host, database and user are required.")
        try:
            ip_address(self.host)
        except ValueError:
            try:
                hostname = self.host.encode("idna").decode("ascii").removesuffix(".")
            except UnicodeError:
                hostname = ""
            label = r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?"
            if len(hostname) > 253 or not all(re.fullmatch(label, part) for part in hostname.split(".")):
                raise ValueError("Host must be a single DNS name or IP address.") from None
        if type(self.port) is not int or not 1 <= self.port <= 65535:
            raise ValueError("Port must be between 1 and 65535.")
        if any(type(t) is not int or not 1 <= t <= 3600 for t in (self.connect_timeout, self.query_timeout)):
            raise ValueError("Timeouts must be between 1 and 3600 seconds.")
        if self.tls not in ("verify-full", "disable"):
            raise ValueError("Choose verify-full or disable for TLS.")
        if self.tls == "disable":
            try:
                loopback = ip_address(self.host).is_loopback
            except ValueError:
                loopback = False
            if not loopback or self.ca_file is not None:
                raise ValueError("TLS disable requires a numeric loopback address and no CA file.")


@dataclass(frozen=True)
class ResultReader:
    columns: tuple[str, ...]
    rows: Iterator[tuple]
