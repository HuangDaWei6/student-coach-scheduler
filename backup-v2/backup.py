import json
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


RELEASE_TAG = "scheduler-backups"
ASSET_NAME = re.compile(r"scheduler-\d{4}-\d{2}-\d{2}\.json")
FIRESTORE_DOCUMENT = (
    "https://firestore.googleapis.com/v1/projects/class-scheduling-dashboard"
    "/databases/(default)/documents/scheduler/shared"
)


class BackupError(Exception):
    pass


def request_json(url, *, operation, method="GET", headers=None, data=None, optional=False):
    try:
        with urlopen(Request(url, data, headers or {}, method=method), timeout=25) as response:
            payload = response.read()
            return json.loads(payload) if payload else None
    except HTTPError as error:
        if optional and error.code == 404:
            return None
        raise BackupError(f"{operation} failed (HTTP {error.code}).") from None
    except (URLError, TimeoutError, ValueError):
        raise BackupError(f"{operation} failed.") from None


def decode_value(value):
    kind, data = next(iter(value.items()))
    if kind == "mapValue":
        return {key: decode_value(item) for key, item in data.get("fields", {}).items()}
    if kind == "arrayValue":
        return [decode_value(item) for item in data.get("values", [])]
    if kind == "integerValue":
        return int(data)
    if kind in {"stringValue", "booleanValue", "doubleValue", "nullValue", "timestampValue"}:
        return data
    raise BackupError("The Firestore document contains an unsupported field type.")


def read_workspace(token):
    headers = {"Authorization": f"Bearer {token}"}
    for attempt in range(5):
        document = request_json(FIRESTORE_DOCUMENT, operation="Read workspace", headers=headers)
        meta = {k: decode_value(v) for k, v in document["fields"].items()}
        if "schemaVersion" not in meta:
            return meta["records"]
        if meta.get("schemaVersion") != 2:
            raise BackupError("Unknown scheduler storage version; backup stopped.")
        generation = meta.get("generation", "")
        if not isinstance(generation, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", generation):
            raise BackupError("Invalid scheduler generation.")
        rows = []
        page_token = None
        while True:
            query = {"pageSize": 1000}
            if page_token:
                query["pageToken"] = page_token
            page = request_json(FIRESTORE_DOCUMENT + "/generations/" + generation + "/schedules?" + urlencode(query),
                                operation="Read lesson documents", headers=headers)
            for item in page.get("documents", []):
                rows.append({k: decode_value(v) for k, v in item["fields"].items()})
            page_token = page.get("nextPageToken")
            if not page_token:
                break
        after = request_json(FIRESTORE_DOCUMENT, operation="Verify backup revision", headers=headers)
        if after.get("updateTime") != document.get("updateTime"):
            continue
        lessons = []
        seen = set()
        for row in rows:
            record = row.get("record")
            if (not isinstance(row.get("revision"), int) or row["revision"] > meta["revision"]
                    or not isinstance(row.get("deleted"), bool) or not isinstance(record, dict)
                    or not isinstance(record.get("id"), str) or record["id"] in seen):
                raise BackupError("Invalid lesson documents; backup stopped.")
            seen.add(record["id"])
            if not row["deleted"]:
                lessons.append(record)
        return {"students": meta["students"], "coaches": meta["coaches"],
                "schedules": sorted(lessons, key=lambda item: item["id"])}
    raise BackupError("Workspace changed repeatedly; retry backup later.")


def sign_in():
    api_key = os.environ["FIREBASE_API_KEY"]
    email = os.environ["FIREBASE_BACKUP_EMAIL"]
    password = os.environ["FIREBASE_BACKUP_PASSWORD"]
    if not all((api_key, email, password)):
        raise BackupError("Set the Firebase API key and both backup-account secrets.")
    auth = request_json(
        "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?"
        + urlencode({"key": api_key}),
        operation="Firebase sign-in",
        method="POST",
        headers={"Content-Type": "application/json"},
        data=json.dumps({"email": email, "password": password, "returnSecureToken": True}).encode(),
    )
    return auth['idToken']


def read_audit_logs(token):
    headers = {"Authorization": f"Bearer {token}"}
    logs = []
    page_token = None
    while True:
        query = {"pageSize": 1000}
        if page_token:
            query["pageToken"] = page_token
        page = request_json(FIRESTORE_DOCUMENT.rsplit('/scheduler/shared', 1)[0] + '/auditLogs?' + urlencode(query),
                            operation="Read audit logs", headers=headers)
        for item in page.get("documents", []):
            log = {k: decode_value(v) for k, v in item["fields"].items()}
            log["id"] = item["name"].rsplit('/', 1)[1]
            logs.append(log)
        page_token = page.get("nextPageToken")
        if not page_token:
            return logs


def purge_expired_audit_logs(token, logs):
    # Only delete records that were included in the successfully uploaded backup.
    now = datetime.now(timezone.utc)
    for log in logs:
        try:
            expires = datetime.fromisoformat(log["expireAt"].replace('Z', '+00:00'))
        except (KeyError, ValueError, TypeError):
            continue
        if expires.tzinfo is None or expires >= now:
            continue
        if not re.fullmatch(r'r\d+-\d+', log["id"]):
            continue
        request_json(FIRESTORE_DOCUMENT.rsplit('/scheduler/shared', 1)[0] + '/auditLogs/' + log["id"],
                     operation="Remove expired audit log", method="DELETE",
                     headers={"Authorization": f"Bearer {token}"}, optional=True)


def read_backup(token=None):
    token = token or sign_in()
    records = read_workspace(token)
    if not isinstance(records, dict) or set(records) != {"students", "coaches", "schedules"}:
        raise BackupError("Firestore records do not match the scheduler backup format.")
    if not all(isinstance(rows, list) and all(isinstance(row, dict) for row in rows)
               for rows in records.values()):
        raise BackupError("Firestore records must contain lists of objects.")
    records["auditLogs"] = read_audit_logs(token)
    return (json.dumps(records, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()


def rotate_backup(repo, token, backup_date):
    api = f"https://api.github.com/repos/{repo}"
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28"}
    repository = request_json(api, operation="Check backup repository visibility", headers=headers)
    if repository.get("visibility") != "private" or repository.get("private") is not True:
        raise BackupError("Backups require a private GitHub repository.")

    release = request_json(f"{api}/releases/tags/{RELEASE_TAG}",
                           operation="Find backup release", headers=headers, optional=True)
    if release is None:
        release = request_json(
            f"{api}/releases", operation="Create backup release", method="POST",
            headers={**headers, "Content-Type": "application/json"},
            data=json.dumps({"tag_name": RELEASE_TAG, "name": "課序排課備份",
                             "make_latest": "false"}).encode(),
        )
    if release.get("immutable"):
        raise BackupError("The backup release must allow its assets to rotate.")

    assets = []
    page = 1
    release_id = release["id"]
    while True:
        batch = request_json(f"{api}/releases/{release_id}/assets?per_page=100&page={page}",
                             operation="List backup release assets", headers=headers)
        assets.extend(asset for asset in batch if ASSET_NAME.fullmatch(asset["name"]))
        if len(batch) < 100:
            break
        page += 1

    name = f"scheduler-{backup_date}.json"
    complete = [asset for asset in assets if asset["state"] == "uploaded" and asset["size"] > 0]
    if not any(asset["name"] == name for asset in complete):
        firebase_token = sign_in()
        data = read_backup(firebase_token)
        for asset in assets[:]:
            if asset["name"] == name:
                request_json(f"{api}/releases/assets/{asset['id']}", method="DELETE",
                             operation="Remove incomplete upload", headers=headers, optional=True)
                assets.remove(asset)
        uploaded = request_json(
            f"https://uploads.github.com/repos/{repo}/releases/{release_id}/assets?"
            + urlencode({"name": name}),
            operation="Upload the new backup", method="POST",
            headers={**headers, "Content-Type": "application/json"}, data=data,
        )
        if (uploaded["state"], uploaded["name"], uploaded["size"]) != ("uploaded", name, len(data)):
            raise BackupError("GitHub did not confirm the full backup upload.")
        assets.append(uploaded)
        complete.append(uploaded)
        # Cleanup is optional; a failure must not invalidate the completed backup.
        try:
            purge_expired_audit_logs(firebase_token, json.loads(data)["auditLogs"])
        except BackupError:
            print("Backup uploaded; expired audit log cleanup will retry on the next backup date.")

    latest = sorted(complete, key=lambda asset: asset["name"], reverse=True)[:2]
    keep = {asset["id"] for asset in latest}
    for asset in assets:
        if asset["id"] not in keep:
            request_json(f"{api}/releases/assets/{asset['id']}", method="DELETE",
                         operation="Rotate the old backup", headers=headers, optional=True)
    print("Available backups:", ", ".join(asset["name"] for asset in latest))


if __name__ == "__main__":
    try:
        taipei = timezone(timedelta(hours=8))
        rotate_backup(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"],
                      datetime.now(taipei).date().isoformat())
    except BackupError as error:
        raise SystemExit(f"Backup failed: {error}") from None
    except (AttributeError, KeyError, TypeError, ValueError, StopIteration):
        # Print only controlled errors. API responses can contain credentials or student records.
        raise SystemExit("Backup failed. Check repository settings, Firebase access, and source data.") from None
