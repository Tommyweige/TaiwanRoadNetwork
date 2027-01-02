"""Tests for scripts/deploy.ps1 and scripts/check_prod.ps1."""

from __future__ import annotations

import os
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
DEPLOY_SCRIPT = REPO_ROOT / "scripts" / "deploy.ps1"
CHECK_PROD_SCRIPT = REPO_ROOT / "scripts" / "check_prod.ps1"


def _find_powershell() -> str | None:
    return shutil.which("powershell") or shutil.which("pwsh")


POWERSHELL = _find_powershell()


@pytest.mark.skipif(POWERSHELL is None, reason="PowerShell is not installed")
def test_deploy_dry_run_packages_backend_app_and_excludes_artifacts() -> None:
    assert POWERSHELL is not None
    backend_app = REPO_ROOT / "backend" / "app"
    pycache_dir = backend_app / "__pycache__"
    had_pycache = pycache_dir.exists()
    pycache_dir.mkdir(exist_ok=True)

    sentinels = [
        pycache_dir / "_trn_deploy_sentinel_169.pyc",
        backend_app / "_trn_deploy_sentinel_169.pyc",
        backend_app / "_trn_deploy_sentinel_169.pyo",
        backend_app / "_trn_deploy_sentinel_169.sqlite",
        backend_app / "_trn_deploy_sentinel_169.sqlite3",
    ]
    for path in sentinels:
        path.write_bytes(b"sentinel")

    try:
        cmd = [
            POWERSHELL,
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(DEPLOY_SCRIPT),
            "-WithBackend",
            "-DryRun",
            "-SkipBuild",
        ]
        proc = subprocess.run(
            cmd,
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
            check=False,
        )
    finally:
        for path in sentinels:
            path.unlink(missing_ok=True)
        if not had_pycache:
            try:
                pycache_dir.rmdir()
            except OSError:
                pass

    assert proc.returncode == 0, f"stdout:\n{proc.stdout}\nstderr:\n{proc.stderr}"

    combined = proc.stdout + "\n" + proc.stderr
    for required in (
        "places/shop_source.py",
        "room_protocol.py",
        "metrics.py",
        "coverage.py",
    ):
        assert required in combined, f"Missing {required!r} in dry-run output:\n{combined}"

    for forbidden in (
        "__pycache__",
        ".pyc",
        ".pyo",
        ".sqlite",
        "_trn_deploy_sentinel_169",
    ):
        assert forbidden not in combined, f"Found forbidden {forbidden!r} in dry-run output:\n{combined}"

    tar_path = Path(os.environ.get("TEMP") or tempfile.gettempdir()) / "trn-deploy" / "backend_app.tar.gz"
    assert tar_path.is_file(), f"Expected archive at {tar_path}"

    with tarfile.open(tar_path, "r:gz") as tf:
        members = [m.name.replace("\\", "/").lstrip("./") for m in tf.getmembers() if m.isfile()]

    for required in (
        "places/shop_source.py",
        "room_protocol.py",
        "metrics.py",
        "coverage.py",
        "main.py",
        "rooms.py",
    ):
        assert required in members, f"Missing {required!r} in backend_app.tar.gz: {members}"

    for member in members:
        parts = member.split("/")
        assert "__pycache__" not in parts, f"Archive leaked __pycache__: {member}"
        assert not member.endswith(".pyc"), f"Archive leaked .pyc: {member}"
        assert not member.endswith(".pyo"), f"Archive leaked .pyo: {member}"
        assert ".sqlite" not in Path(member).name, f"Archive leaked .sqlite*: {member}"


@pytest.mark.skipif(POWERSHELL is None, reason="PowerShell is not installed")
def test_check_prod_parses_cleanly_and_declares_expected_defaults() -> None:
    assert POWERSHELL is not None
    assert CHECK_PROD_SCRIPT.is_file(), f"Missing {CHECK_PROD_SCRIPT}"

    ps_expr = (
        "$tokens = $null; $errors = $null; "
        f"$ast = [System.Management.Automation.Language.Parser]::ParseFile('{CHECK_PROD_SCRIPT}', [ref]$tokens, [ref]$errors); "
        "if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.ToString() }; exit 1 }; "
        "$params = $ast.ParamBlock.Parameters; "
        "$out = $params | ForEach-Object { \"$($_.Name.VariablePath.UserPath)=$($_.DefaultValue.Extent.Text)\" }; "
        "$out -join \"`n\""
    )
    proc = subprocess.run(
        [POWERSHELL, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_expr],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        check=False,
    )
    assert proc.returncode == 0, f"Parse failed:\nstdout:\n{proc.stdout}\nstderr:\n{proc.stderr}"
    assert "HostAlias=\"arm-a1\"" in proc.stdout or "HostAlias='arm-a1'" in proc.stdout, proc.stdout
    assert (
        "BaseUrl=\"https://meet.tommypan.com\"" in proc.stdout
        or "BaseUrl='https://meet.tommypan.com'" in proc.stdout
    ), proc.stdout

    content = CHECK_PROD_SCRIPT.read_text(encoding="utf-8")
    for required in (
        "trn-backend",
        "trn-rooms",
        "caddy",
        "/srv/trn/cache-current",
        "TRN_METRICS_TOKEN",
        "/api/graph/status",
        "/rooms/health",
    ):
        assert required in content, f"Missing {required!r} in check_prod.ps1"
