import os
import re
import sqlite3
from services import tenancy
from pathlib import Path

DB_DIR = Path(__file__).resolve().parent / "data"
DB_PATH = DB_DIR / "hackstage.db"
LOGOS_DIR = DB_DIR / "logos"
EVIDENCE_DIR = DB_DIR / "evidence"
UPLOADS_DIR = DB_DIR / "uploads"
DEMO_CCTV_DIR = DB_DIR / "demo_cctv"

DEFAULT_DEMO_CCTVS: tuple[tuple[str, str, str, str, tuple[str, ...]], ...] = (
    (
        "cctv_coca_cola",
        "Coca-Cola Stand CCTV",
        "coca_cola_stand_cctv.mp4",
        "Default looping CCTV feed monitoring the Coca-Cola stand",
        ("coca cola", "coca-cola"),
    ),
    (
        "cctv_banca_transilvania",
        "Banca Transilvania Stand CCTV",
        "banca_transilvania_stand_cctv.mp4",
        "Default looping CCTV feed monitoring the Banca Transilvania stand",
        ("banca transilvania",),
    ),
    (
        "cctv_ursus",
        "Ursus Stand CCTV",
        "ursus_stand_cctv.mp4",
        "Default looping CCTV feed monitoring the Ursus stand",
        ("ursus",),
    ),
    (
        "cctv_orange",
        "Orange Stand CCTV",
        "orange_stand_cctv.mp4",
        "Default looping CCTV feed monitoring the Orange stand",
        ("orange",),
    ),
    (
        "cctv_lidl",
        "Lidl Stand CCTV",
        "lidl_stand_cctv.mp4",
        "Default looping CCTV feed monitoring the Lidl stand",
        ("lidl",),
    ),
    (
        "cctv_emag",
        "eMAG Stand CCTV",
        "emag_stand_cctv.mp4",
        "Default looping CCTV feed monitoring the eMAG stand",
        ("emag",),
    ),
)


class _Row(dict):
    """Support both named columns and positional aggregates like sqlite3.Row."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


class PostgresConnection:
    """Bridge the backend's qmark queries and insertion-order rowid to psycopg."""

    def __init__(self, url: str):
        import psycopg
        from psycopg.rows import class_row

        self.conn = psycopg.connect(url, row_factory=class_row(_Row), connect_timeout=5)

    def execute(self, query, params=None):
        if params is not None:
            query = query.replace("%", "%%").replace("?", "%s")
        return self.conn.execute(query, params)

    def executescript(self, schema: str):
        schema = re.sub(
            r"(CREATE TABLE IF NOT EXISTS \w+ \()",
            r"\1 rowid BIGINT GENERATED ALWAYS AS IDENTITY,",
            schema,
        )
        self.conn.execute(schema.replace(" REAL", " DOUBLE PRECISION"))

    def commit(self):
        self.conn.commit()

    def rollback(self):
        self.conn.rollback()

    def close(self):
        self.conn.close()


Connection = sqlite3.Connection | PostgresConnection


def media_dir(path: Path) -> Path:
    return path if tenancy.tenant.get() == "default" else path / tenancy.namespace()


def get_connection(*, central=False) -> Connection:
    DB_DIR.mkdir(parents=True, exist_ok=True)
    LOGOS_DIR.mkdir(parents=True, exist_ok=True)
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    DEMO_CCTV_DIR.mkdir(parents=True, exist_ok=True)
    scoped = not central and tenancy.tenant.get() != "default"
    if url := os.getenv("DATABASE_URL"):
        conn = PostgresConnection(url)
        if scoped:
            conn.execute(f"SET search_path TO {tenancy.namespace()}")
        return conn
    path = DB_PATH.with_name(tenancy.namespace() + ".db") if scoped else DB_PATH
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def _ensure_column(conn: Connection, table: str, column: str, definition: str) -> None:
    if isinstance(conn, PostgresConnection):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {definition}")
        return
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


_initialized = set()


def init_db() -> None:
    # Many existing request handlers call init_db. Avoid repeated exclusive
    # ALTER TABLE locks once this process has migrated the PostgreSQL database.
    url = os.getenv("DATABASE_URL")
    key = (url, tenancy.tenant.get())
    if url and key in _initialized:
        return
    conn = get_connection()
    try:
        if url and tenancy.tenant.get() != "default":
            conn.execute(f"CREATE SCHEMA IF NOT EXISTS {tenancy.namespace()}")
        if tenancy.tenant.get() == "default":
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS tenants (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL,
                    max_cameras INTEGER CHECK (max_cameras >= 0),
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL CHECK (role IN ('organizer','sponsor')),
                    tenant_id TEXT NOT NULL REFERENCES tenants(id),
                    brand_id TEXT,
                    CHECK (role != 'sponsor' OR brand_id IS NOT NULL)
                );
                CREATE UNIQUE INDEX IF NOT EXISTS users_email_ci ON users (LOWER(email));
            """)
            conn.execute(
                "INSERT INTO tenants (id,name,max_cameras) VALUES ('default','Default',?) "
                "ON CONFLICT(id) DO NOTHING", (tenancy.default_limit(),)
            )
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS brands (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                tier TEXT NOT NULL DEFAULT 'partner',
                logo_url TEXT,
                keywords_json TEXT NOT NULL DEFAULT '[]',
                exposure_score REAL NOT NULL DEFAULT 0.0,
                health TEXT NOT NULL DEFAULT 'on_track',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS contract_obligations (
                id TEXT PRIMARY KEY,
                brand_id TEXT NOT NULL,
                metric_kind TEXT NOT NULL,
                label TEXT NOT NULL,
                target_value REAL NOT NULL,
                current_value REAL NOT NULL DEFAULT 0.0,
                unit TEXT NOT NULL,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS media_sources (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                source_type TEXT NOT NULL,
                url TEXT,
                state TEXT NOT NULL DEFAULT 'idle',
                fps REAL,
                last_checked_at TEXT
            );

            CREATE TABLE IF NOT EXISTS detection_events (
                id TEXT PRIMARY KEY,
                source_id TEXT NOT NULL,
                brand_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                value REAL NOT NULL,
                confidence REAL NOT NULL DEFAULT 0.0,
                evidence_url TEXT,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (source_id) REFERENCES media_sources(id) ON DELETE CASCADE,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS feedback_logs (
                id TEXT PRIMARY KEY,
                brand_id TEXT,
                source_module TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'update',
                message TEXT NOT NULL,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id TEXT PRIMARY KEY,
                brand_id TEXT,
                source_module TEXT NOT NULL,
                severity TEXT NOT NULL DEFAULT 'info',
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                suggestion TEXT,
                acknowledged INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS event_channels (
                id TEXT PRIMARY KEY,
                platform TEXT NOT NULL,
                identifier TEXT NOT NULL,
                display_name TEXT NOT NULL,
                content_types_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'idle',
                last_scanned_at TEXT,
                items_found INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS livestream_timestamps (
                id TEXT PRIMARY KEY,
                brand_id TEXT NOT NULL,
                channel_id TEXT,
                source_id TEXT,
                livestream_title TEXT NOT NULL,
                livestream_url TEXT NOT NULL,
                timestamp_sec INTEGER NOT NULL DEFAULT 0,
                timestamp_label TEXT NOT NULL,
                method TEXT NOT NULL DEFAULT 'ocr',
                confidence REAL NOT NULL DEFAULT 0.0,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
                FOREIGN KEY (channel_id) REFERENCES event_channels(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS social_captures (
                id TEXT PRIMARY KEY,
                brand_id TEXT NOT NULL,
                channel_id TEXT,
                platform TEXT NOT NULL,
                content_type TEXT NOT NULL DEFAULT 'post',
                author_handle TEXT NOT NULL,
                post_url TEXT,
                caption TEXT NOT NULL DEFAULT '',
                hashtag_or_location TEXT,
                screenshot_url TEXT,
                confidence REAL NOT NULL DEFAULT 0.0,
                captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
                FOREIGN KEY (channel_id) REFERENCES event_channels(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS brand_sources (
                brand_id TEXT NOT NULL,
                source_id TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (brand_id, source_id),
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE,
                FOREIGN KEY (source_id) REFERENCES media_sources(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS pending_reviews (
                id TEXT PRIMARY KEY,
                source_id TEXT NOT NULL,
                source_name TEXT NOT NULL DEFAULT '',
                brand_id TEXT NOT NULL,
                brand_name TEXT NOT NULL,
                kind TEXT NOT NULL DEFAULT 'logo_screentime',
                value REAL NOT NULL DEFAULT 1.5,
                confidence REAL NOT NULL DEFAULT 0.55,
                method TEXT NOT NULL DEFAULT 'orb',
                matched_text TEXT,
                bbox_json TEXT NOT NULL DEFAULT '[]',
                crop_url TEXT,
                evidence_url TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                resolved_brand_id TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved_at TEXT,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS brand_learning_rules (
                id TEXT PRIMARY KEY,
                brand_id TEXT NOT NULL,
                rule_type TEXT NOT NULL,
                value TEXT NOT NULL,
                source_review_id TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (brand_id) REFERENCES brands(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS venue_cameras (
                id TEXT PRIMARY KEY,
                source_id TEXT,
                name TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'offline',
                pos_x REAL NOT NULL DEFAULT 0.0,
                pos_y REAL NOT NULL DEFAULT 0.0,
                pos_z REAL NOT NULL DEFAULT 0.0,
                look_x REAL,
                look_y REAL,
                look_z REAL,
                monitored_stands_json TEXT NOT NULL DEFAULT '[]',
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            """
        )
        _ensure_column(conn, "brands", "logo_url", "TEXT")
        _ensure_column(conn, "brands", "keywords_json", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(conn, "brands", "event_start_date", "TEXT")
        _ensure_column(conn, "brands", "event_end_date", "TEXT")
        _ensure_column(conn, "event_channels", "date_from", "TEXT")
        _ensure_column(conn, "event_channels", "date_to", "TEXT")
        _ensure_column(conn, "venue_cameras", "brand_id", "TEXT")
        _ensure_column(
            conn,
            "media_sources",
            "perimeter_json",
            "TEXT NOT NULL DEFAULT '[[0.15,0.35],[0.85,0.35],[0.85,0.92],[0.15,0.92]]'",
        )
        _ensure_column(conn, "media_sources", "min_dwell_sec", "INTEGER NOT NULL DEFAULT 5")
        _ensure_column(conn, "media_sources", "description", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "media_sources", "role", "TEXT NOT NULL DEFAULT 'stand'")
        _ensure_column(conn, "media_sources", "webrtc_url", "TEXT")
        _ensure_column(conn, "media_sources", "mjpeg_url", "TEXT")
        _ensure_column(conn, "brands", "nibiru_json", "TEXT")
        from services import demo_streams

        if tenancy.tenant.get() == "default" and not tenancy.enabled() and tenancy.default_limit() is None:
            if demo_streams.is_enabled():
                demo_streams.seed_demo_streams(conn)
            else:
                _seed_default_demo_cctvs(conn)
                _seed_default_youtube_livestream(conn)
        conn.commit()
        if url:
            _initialized.add(key)
    finally:
        conn.close()


def _seed_default_demo_cctvs(conn: Connection) -> None:
    """Seed the 6 bundled stand CCTV feeds as default live looping cameras."""
    brands_by_name = {
        str(row["name"]).strip().lower(): str(row["id"])
        for row in conn.execute("SELECT id, name FROM brands").fetchall()
    }
    for source_id, name, filename, description, aliases in DEFAULT_DEMO_CCTVS:
        if not (DEMO_CCTV_DIR / filename).is_file():
            continue
        conn.execute(
            """
            INSERT INTO media_sources (id, name, source_type, url, state, fps, description)
            VALUES (?, ?, 'cctv', ?, 'live', 2.0, ?) ON CONFLICT DO NOTHING
            """,
            (source_id, name, f"/media/demo_cctv/{filename}", description),
        )
        matched_brand_id = next((brands_by_name[a] for a in aliases if a in brands_by_name), None)
        if matched_brand_id:
            conn.execute(
                "INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (matched_brand_id, source_id),
            )


def _seed_default_youtube_livestream(conn: Connection) -> None:
    """Seed the bundled Main Stage video as a default looping YouTube livestream channel."""
    if not (DEMO_CCTV_DIR / "main_stage_brands.mp4").is_file():
        return
    conn.execute(
        """
        INSERT INTO event_channels
          (id, platform, identifier, display_name, content_types_json, status)
        VALUES
          ('ch_main_stage_yt_live', 'youtube', '/media/demo_cctv/main_stage_brands.mp4',
           'Main Stage — Official YouTube Livestream', '["livestream"]', 'active') ON CONFLICT DO NOTHING
        """
    )
