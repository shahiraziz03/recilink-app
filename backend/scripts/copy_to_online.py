"""
Copies the PostgreSQL database of this computer to an empty online one (Supabase).

Run it yourself from the backend folder. It asks for passwords, which are never shown:
  python -m scripts.copy_to_online --setup         makes backend/.env.online
  python -m scripts.copy_to_online                 dry run: shows what would be copied, writes nothing
  python -m scripts.copy_to_online --apply CODE    does what the dry run with this code showed

.env is the database of this computer: it is only read, in a READ ONLY transaction.
.env.online is the online one: it must be empty. Nothing is ever deleted there.

Three things are not copied as they are:
  - The passwords of the test users. They are in the public repository, so they get a new one.
  - The videos of Khairul Aming's recipes, which are only for a private demo. The
    recipe, its photo and the link to the original video stay.
  - Password reset codes.

Neo4j does not change. The ids stay the same, so the graph fits both databases.
"""

import argparse
import asyncio
import getpass
import hashlib
import json
import os
import re
import secrets
import ssl
import sys
from pathlib import Path
from urllib.parse import unquote

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)  # .env is read from here
sys.path.insert(0, str(BACKEND_DIR))

from dotenv import dotenv_values  # noqa: E402
from sqlalchemy import URL, func, insert, select, text  # noqa: E402
from sqlalchemy.ext.asyncio import create_async_engine  # noqa: E402

import app.main  # noqa: E402, F401  (loads every table)
from app.core.account_rules import MIN_PASSWORD_LENGTH  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.session import Base, engine as local  # noqa: E402

ONLINE = Path(".env.online")
TEST_USER = re.compile(r"(testuser\d*|test\d+|checkuser\d*)")
SKIP = {"password_resets", "graph_jobs"}
TABLES = [t for t in Base.metadata.sorted_tables if t.name not in SKIP]


def setup():
    """Everything of .env, with the address of the online database and a new secret key."""
    if ONLINE.exists():
        sys.exit("backend/.env.online is already there. Delete it first if you want to make it again.")
    link = input("Paste the Session pooler connection string of Supabase: ").strip().strip('"')
    # Not urlsplit: the string has [YOUR-PASSWORD] in it, and it does not like the brackets
    parts = re.fullmatch(r"postgres(?:ql)?://([^:@/]+)(?::.*)?@([^:@/]+):(\d+)/(\w+)(?:\?.*)?", link)
    if not parts or not parts[2].endswith(".pooler.supabase.com"):
        sys.exit("This is not the Session pooler string. In Supabase: Connect, then Session pooler.")
    user, host, port, name = parts.groups()
    if port != "5432":
        sys.exit(f"This string has port {port}. Choose Session pooler, which has port 5432.")
    password = getpass.getpass("Database password of Supabase (you see nothing while you type or paste): ").strip()
    if not password or "'" in password or "\n" in password:
        sys.exit("The password is empty or has a ' in it. Reset it in Supabase and try again.")
    changed = {"POSTGRES_SERVER": host, "POSTGRES_PORT": port, "POSTGRES_USER": unquote(user),
               "POSTGRES_PASSWORD": password, "POSTGRES_DB": name, "POSTGRES_SSL": "true",
               "SECRET_KEY": secrets.token_urlsafe(48), "PYTHON_VERSION": "3.13.2"}
    values = {**{k: v for k, v in dotenv_values(".env").items() if v}, **changed}
    values.pop("SQL_ECHO", None)
    # Quotes only where they are needed: Render reads this file too
    ONLINE.write_text("".join(f"{k}={v}\n" if re.fullmatch(r"[\w.:/+@%~=,-]+", v) else f"{k}='{v}'\n"
                              for k, v in values.items()), encoding="utf-8")
    print(f"Made backend/.env.online with {len(values)} settings. Git ignores this file. Do not send it to anyone.")
    print("Settings:", ", ".join(values))


def online_engine():
    if not ONLINE.exists():
        sys.exit("There is no backend/.env.online yet. Run this first: python -m scripts.copy_to_online --setup")
    v = dotenv_values(ONLINE)
    url = URL.create("postgresql+asyncpg", v["POSTGRES_USER"], v["POSTGRES_PASSWORD"], v["POSTGRES_SERVER"],
                     int(v["POSTGRES_PORT"]), v["POSTGRES_DB"])
    here = local.url
    if (url.host, url.port, url.database) == (here.host, here.port, here.database):
        sys.exit("STOPPED. .env and .env.online are the same database.")
    extra = {}
    if (v.get("POSTGRES_SSL") or "").lower() == "true":
        extra["ssl"] = ssl.create_default_context()
        extra["ssl"].check_hostname, extra["ssl"].verify_mode = False, ssl.CERT_NONE  # same as app/db/session.py
    return create_async_engine(url, connect_args={"timeout": 30, **extra})


async def read_local():
    async with local.connect() as db:
        await db.execute(text("SET TRANSACTION READ ONLY"))
        there = {}
        for name, column in await db.execute(text(
                "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'")):
            there.setdefault(name, set()).add(column)
        known = {t.name: {c.name for c in t.columns} for t in Base.metadata.sorted_tables}
        lost = [f"{t}.{c}" for t in there if t in known for c in sorted(there[t] - known[t])]
        other = sorted(t for t in there if t not in known)
        rows = {}
        for t in TABLES:
            rows[t.name] = []
            if t.name in there:
                order = list(t.primary_key.columns)
                found = await db.execute(select(*[c for c in t.columns if c.name in there[t.name]]).order_by(*order))
                rows[t.name] = [dict(r._mapping) for r in found]
    return rows, lost, other


async def online_rows(db) -> dict:
    there = {r[0] for r in await db.execute(text(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"))}
    return {t.name: await db.scalar(select(func.count()).select_from(t))
            for t in Base.metadata.sorted_tables if t.name in there}


def checksum(rows) -> str:
    return hashlib.sha256(json.dumps(rows, sort_keys=True, default=str).encode()).hexdigest()


async def run(code):
    print("APPLY" if code else "DRY RUN: nothing is written")
    rows, lost, other = await read_local()
    tests = [u for u in rows["users"] if TEST_USER.fullmatch(u["username"])]
    famous = {r["id"] for r in rows["recipes"] if r["source"] == "khairulaming_tiktok"}
    videos = [p for p in rows["posts"] if p["recipe_id"] in famous and p["video_url"]]

    online = online_engine()
    try:
        async with online.connect() as db:
            await db.execute(text("SET TRANSACTION READ ONLY"))
            now = await online_rows(db)
        print(f"Connected to the online database: {'***.pooler.supabase.com' if 'supabase' in online.url.host else 'yes'}")
        print("\nTable                  here  online now")
        for t in TABLES:
            print(f"  {t.name:18} {len(rows[t.name]):>6} {now.get(t.name, 0):>8}")
        print(f"\nNew password for {len(tests)} test users: {', '.join(u['username'] for u in tests)}")
        print(f"Left out: {len(videos)} videos of Khairul Aming's recipes")
        for p in videos:
            if not p["cover_photo_url"]:
                print(f"  post {p['id']} has no cover photo of its own, the photo of the recipe shows")
        if other:
            print(f"Not copied, the app does not use them: {', '.join(other)}")
        if lost:
            sys.exit(f"\nSTOPPED, nothing was written. The app does not know these columns: {', '.join(lost)}")
        if any(now.values()):
            sys.exit("\nSTOPPED, nothing was written. The online database is not empty.")
        right = checksum(rows)[:8]
        if not code:
            print(f"\nDRY RUN finished. Nothing was written.\nCode for this exact data: {right}")
            return
        if code != right:
            sys.exit(f"\nSTOPPED, nothing was written. This data has the code {right}, not {code}.\n"
                     "Something changed after the dry run. Stop the backend and run the dry run again.")

        new = getpass.getpass(f"\nNew password for the test users ({MIN_PASSWORD_LENGTH} or more characters, not shown): ")
        if len(new) < MIN_PASSWORD_LENGTH or new != getpass.getpass("The same password again: "):
            sys.exit("STOPPED, nothing was written. Too short, or not the same.")
        hashed = hash_password(new)
        for u in tests:
            u["hashed_password"] = hashed
        for p in videos:
            p["video_url"] = None

        async with online.begin() as db:  # all or nothing
            await db.run_sync(Base.metadata.create_all)
            for t in TABLES:
                if rows[t.name]:
                    await db.execute(insert(t), rows[t.name])
            for t in Base.metadata.sorted_tables:
                if "id" in t.columns:
                    await db.execute(text(f"SELECT setval(pg_get_serial_sequence('{t.name}', 'id'), "
                                          f"(SELECT coalesce(max(id), 1) FROM {t.name}), "
                                          f"(SELECT count(*) > 0 FROM {t.name}))"))
                # Supabase also has an open web API on these tables. This closes it, and
                # the backend still works because it owns the tables.
                await db.execute(text(f"ALTER TABLE {t.name} ENABLE ROW LEVEL SECURITY"))
            wrong = []
            for t in TABLES:
                columns = list(rows[t.name][0]) if rows[t.name] else []
                back = [dict(r._mapping) for r in await db.execute(
                    select(*[t.c[c] for c in columns]).order_by(*t.primary_key.columns))] if columns else []
                if checksum(back) != checksum(rows[t.name]):
                    wrong.append(t.name)
            if wrong:
                raise SystemExit(f"STOPPED, nothing was kept. Not the same after the copy: {', '.join(wrong)}")
        print(f"\nRESULT: {sum(map(len, rows.values()))} rows copied, every table is the same as here.")
        print("From now on, use the online database. What you change in the old one does not go online.")
    finally:
        await online.dispose()


async def main():
    parser = argparse.ArgumentParser(description="Copy this database to an empty online one. Dry run by default.")
    parser.add_argument("--setup", action="store_true", help="make backend/.env.online")
    parser.add_argument("--apply", metavar="CODE", help="the code printed by the dry run")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if args.setup:
        return setup()
    local.echo = False
    try:
        await run(args.apply)
    finally:
        await local.dispose()


if __name__ == "__main__":
    asyncio.run(main())
