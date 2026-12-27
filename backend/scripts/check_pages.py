"""Checks for the Notes section's pages: versions, conflicts, limits, images and ordering.

Two of the checks need real, separate transactions, so this commits to the dev database. It works
only on users it creates, and deletes them (with their rows and files) at the end.

The backend must be running: requests go to it over HTTP. Run from the repo root:
    docker compose exec backend python -m scripts.check_pages
"""
import json
import os
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone

import crud
import models
import schemas
from database import SessionLocal
from security import create_access_token

CHECKS = []
NOW = "2026-12-27T10:00:00+00:00"


class Response:
    def __init__(self, status_code, data):
        self.status_code = status_code
        self.text = data.decode()

    def json(self):
        return json.loads(self.text)


class Http:
    """Just enough of an HTTP client that the backend image needs no extra package."""

    def __init__(self, token=None):
        self.headers = {"Authorization": f"Bearer {token}"} if token else {}

    def _send(self, method, path, data=None, content_type=None, params=None):
        url = "http://localhost:8000" + path + ("?" + urllib.parse.urlencode(params) if params else "")
        headers = {**self.headers, **({"Content-Type": content_type} if content_type else {})}
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return Response(response.status, response.read())
        except urllib.error.HTTPError as exc:
            return Response(exc.code, exc.read())

    def get(self, path, params=None):
        return self._send("GET", path, params=params)

    def post_json(self, path, body):
        return self._send("POST", path, json.dumps(body).encode(), "application/json")

    def post_file(self, path, params, name, content):
        boundary = uuid.uuid4().hex
        head = f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n\r\n'
        data = head.encode() + content + f"\r\n--{boundary}--\r\n".encode()
        return self._send("POST", path, data, f"multipart/form-data; boundary={boundary}", params)


def check(fn):
    CHECKS.append(fn)
    return fn


class World:
    """One user with a few devices, talking to the API the way the app does."""

    def __init__(self):
        with SessionLocal() as db:
            user = models.User(mobile_number=f"+00{uuid.uuid4().hex[:12]}", password_hash="x", is_mobile_verified=True)
            db.add(user)
            db.commit()
            self.user_id = user.id
        token = create_access_token({"sub": self.user_id, "mobile_number": "x"})
        self.http = Http(token)

    def push(self, device, *ops):
        body = {"client_id": device, "ops": [{"op_id": str(uuid.uuid4()), **op} for op in ops]}
        response = self.http.post_json("/api/sync/push", body)
        assert response.status_code == 200, response.text
        return response.json()["results"]

    def one(self, device, kind, **payload):
        return self.push(device, {"type": kind, "payload": payload})[0]

    def meta(self, device, page_id, text="m", base=None):
        return self.one(device, "page_meta", id=page_id, meta=f"v1:{text}", base_version=base)

    def body(self, device, page_id, text="b", base=None, refs=None):
        return self.one(
            device, "page_body", id=page_id, body=f"v1z:{text}", base_version=base, edited_at=NOW, referenced_uploads=refs
        )

    def changes(self, since=0, limit=500):
        response = self.http.get("/api/pages/changes", params={"since": since, "limit": limit})
        assert response.status_code == 200, response.text
        return response.json()

    def get_body(self, page_id):
        return self.http.get(f"/api/pages/{page_id}/body")

    def upload(self, page_id):
        name = f"{uuid.uuid4()}.enc"
        response = self.http.post_file("/api/upload", {"note_id": page_id, "filename": name}, name, b"x")
        assert response.status_code == 200, response.text
        return name

    def files(self, page_id):
        folder = os.path.join(crud.UPLOAD_DIR, self.user_id, page_id)
        return set(os.listdir(folder)) if os.path.isdir(folder) else set()

    def close(self):
        with SessionLocal() as db:
            crud.delete_user(db, self.user_id)


def new_id():
    return str(uuid.uuid4())


@check
def create_and_read_back(w):
    p = new_id()
    made = w.meta("A", p)
    assert (made["result"], made["page"]["meta_version"], made["page"]["body_version"]) == ("applied", 1, 0)
    assert w.get_body(p).json() == {"body": None, "body_version": 0}
    saved = w.body("A", p, "hello")
    assert (saved["result"], saved["page"]["body_version"], saved["page"]["meta_version"]) == ("applied", 1, 1)
    assert w.get_body(p).json() == {"body": "v1z:hello", "body_version": 1}
    row = w.changes()["pages"][-1]
    assert row["id"] == p and "body" not in row
    assert datetime.fromisoformat(row["edited_at"]) == datetime(2026, 12, 27, 10, tzinfo=timezone.utc)


@check
def stale_writes_conflict_and_change_nothing(w):
    p = new_id()
    w.meta("A", p, "one")
    w.body("A", p, "one")
    assert w.meta("B", p, "two", base=1)["result"] == "applied"
    assert w.body("B", p, "two", base=1)["result"] == "applied"
    meta, body = w.meta("A", p, "three", base=1), w.body("A", p, "three", base=1)
    assert (meta["result"], meta["page"]["meta"], meta["page"]["meta_version"]) == ("conflict", "v1:two", 2)
    assert (body["result"], body["page"]["body_version"]) == ("conflict", 2)
    assert w.get_body(p).json()["body"] == "v1z:two"
    assert w.body("C", p, "x", base=None)["result"] == "conflict"


@check
def own_later_writes_never_conflict(w):
    p = new_id()
    w.meta("A", p)
    for text in ("one", "two", "three"):
        assert w.body("A", p, text, base=None)["result"] == "applied"
    assert w.get_body(p).json() == {"body": "v1z:three", "body_version": 3}


@check
def details_and_content_are_independent(w):
    p = new_id()
    w.meta("A", p)
    w.body("A", p)
    assert w.meta("B", p, "renamed", base=1)["result"] == "applied"
    assert w.body("A", p, "edited", base=1)["result"] == "applied"
    assert w.body("B", p, "again", base=2)["result"] == "applied"


@check
def delete_respects_edits_made_elsewhere(w):
    p = new_id()
    w.meta("A", p)
    w.body("A", p)
    w.body("B", p, "newer", base=1)
    refused = w.one("A", "page_delete", id=p, base_meta_version=1, base_body_version=1)
    assert refused["result"] == "conflict" and not refused["page"]["deleted"]
    assert w.get_body(p).json()["body"] == "v1z:newer"
    w.meta("B", p, "restored", base=1)
    assert w.one("A", "page_delete", id=p, base_meta_version=1, base_body_version=2)["result"] == "conflict"
    assert w.one("A", "page_delete", id=p, base_meta_version=2, base_body_version=2)["result"] == "applied"


@check
def deleted_pages_stay_deleted(w):
    p = new_id()
    w.meta("A", p)
    w.body("A", p)
    w.one("A", "page_delete", id=p, base_meta_version=1, base_body_version=1)
    assert w.get_body(p).status_code == 404
    row = [r for r in w.changes()["pages"] if r["id"] == p][0]
    assert row["deleted"] and row["meta"] == ""
    # Even the device that deleted it can't write to it again.
    for device in ("A", "B"):
        for result in (w.meta(device, p, base=2), w.body(device, p, base=1)):
            assert result["result"] == "conflict" and result["page"]["deleted"]
    assert w.one("B", "page_delete", id=p, base_meta_version=1, base_body_version=1)["result"] == "applied"
    assert w.one("B", "page_delete", id=new_id())["result"] == "applied"


@check
def other_users_are_kept_out(w):
    p = new_id()
    w.meta("A", p)
    w.body("A", p, "secret")
    other = World()
    try:
        assert other.get_body(p).status_code == 404
        assert other.changes()["pages"] == []
        for result in (
            other.meta("X", p, base=1),
            other.body("X", p, base=1),
            other.one("X", "page_delete", id=p, base_meta_version=1, base_body_version=1),
        ):
            assert result["result"] == "error" and result.get("page") is None, result
    finally:
        other.close()
    assert w.get_body(p).json()["body"] == "v1z:secret"
    assert Http().get(f"/api/pages/{p}/body").status_code == 401


@check
def bad_input_is_rejected(w):
    p = new_id()
    w.meta("A", p)
    room = crud.PAGE_MAX_BODY - len("v1z:")
    assert w.body("A", p, "x" * room)["result"] == "applied"
    assert w.body("A", p, "x" * (room + 1))["result"] == "error"
    assert w.meta("A", p, "x" * crud.PAGE_MAX_META)["result"] == "error"
    assert w.one("A", "page_meta", id=p, meta="plain title")["result"] == "error"
    assert w.one("A", "page_body", id=p, body="v1:notzipped", edited_at=NOW)["result"] == "error"
    assert w.one("A", "page_body", id=p, body="v1z:x")["result"] == "error"
    assert w.one("A", "page_body", id=p, body="v1z:x", edited_at="soon")["result"] == "error"
    assert w.one("A", "page_body", id=p, body="v1z:x", edited_at=NOW, referenced_uploads="a.enc")["result"] == "error"
    assert w.one("A", "page_meta", id="../../etc", meta="v1:x")["result"] == "error"
    assert w.body("A", new_id())["result"] == "not_found"


@check
def repeated_push_applies_once(w):
    p = new_id()
    w.meta("A", p)
    op = {"op_id": str(uuid.uuid4()), "type": "page_body"}
    op["payload"] = {"id": p, "body": "v1z:once", "base_version": None, "edited_at": NOW}
    assert w.push("A", op)[0]["result"] == "applied"
    assert w.push("A", op)[0]["result"] == "applied"
    assert w.get_body(p).json()["body_version"] == 1


@check
def images_follow_the_page(w):
    p, q = new_id(), new_id()
    w.meta("A", p)
    keep, drop, elsewhere = w.upload(p), w.upload(p), w.upload(q)
    w.body("A", p, refs=None)
    assert w.files(p) == {keep, drop}
    w.body("B", p, "stale", base=None, refs=[])
    assert w.files(p) == {keep, drop}, "a refused write must not remove images"
    w.body("A", p, refs=[keep])
    assert w.files(p) == {keep}
    snapshot = w.http.get("/api/sync/snapshot").json()["uploads"]
    assert f"/api/uploads/{p}/{keep}" in snapshot
    w.one("A", "page_delete", id=p, base_meta_version=1, base_body_version=2)
    assert w.files(p) == set() and w.files(q) == {elsewhere}


@check
def changes_come_in_pages(w):
    ids = [new_id() for _ in range(5)]
    w.push("A", *({"type": "page_meta", "payload": {"id": i, "meta": "v1:x"}} for i in ids))
    seen, since, more = [], 0, True
    while more:
        page = w.changes(since, limit=2)
        seen += [row["id"] for row in page["pages"]]
        since, more = page["next_since"], page["more"]
    assert seen == ids
    w.meta("A", ids[0], "again")
    assert [row["id"] for row in w.changes(since)["pages"]] == [ids[0]]


@check
def two_writers_at_once(w):
    """Both start from version 1: exactly one may win, and seq order must equal commit order."""
    for _ in range(10):
        p = new_id()
        w.meta("A", p)
        w.body("A", p)
        barrier, outcomes = threading.Barrier(2), {}

        def write(device):
            payload = {"id": p, "body": f"v1z:{device}", "base_version": 1, "edited_at": NOW}
            op = schemas.SyncOp(op_id=str(uuid.uuid4()), type="page_body", payload=payload)
            with SessionLocal() as db:
                barrier.wait()
                outcomes[device] = crud.apply_sync_ops(db, w.user_id, device, [op])[0]["result"]

        threads = [threading.Thread(target=write, args=(device,)) for device in ("B", "C")]
        [t.start() for t in threads]
        [t.join() for t in threads]
        assert sorted(outcomes.values()) == ["applied", "conflict"], outcomes
        winner = next(device for device, result in outcomes.items() if result == "applied")
        assert w.get_body(p).json() == {"body": f"v1z:{winner}", "body_version": 2}


@check
def account_deletion_removes_everything(w):
    gone = World()
    p = new_id()
    gone.meta("A", p)
    gone.upload(p)
    gone.close()
    with SessionLocal() as db:
        assert db.query(models.Page).filter(models.Page.user_id == gone.user_id).count() == 0
    assert not os.path.exists(os.path.join(crud.UPLOAD_DIR, gone.user_id))


def main():
    failed = 0
    for fn in CHECKS:
        world = World()
        try:
            fn(world)
            print(f"ok    {fn.__name__}")
        except Exception as exc:
            failed += 1
            print(f"FAIL  {fn.__name__}: {type(exc).__name__}: {exc}")
        finally:
            world.close()
    print(f"{len(CHECKS) - failed} passed, {failed} failed")
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
