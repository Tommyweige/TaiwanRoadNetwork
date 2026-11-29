"""The one coverage box: Taiwan island. Penghu, Kinmen, Matsu and the mainland are outside."""

import pytest
from app.coverage import bbox_string, contains
from app.main import app
from fastapi.testclient import TestClient

from tests.test_snap_check import _check, _point, _write_cache

# lng, lat. Taipei and the four shoreline extremes of Taiwan island.
INSIDE = [
    (121.517, 25.048),
    (120.0358, 23.1008),
    (122.0061, 25.0099),
    (121.5369, 25.2995),
    (120.8528, 21.9022),
]
# Penghu, Kinmen, Matsu Nangan, Dongyin, Xiamen, and points beyond the box.
OUTSIDE = [
    (119.566, 23.569),
    (118.317, 24.449),
    (119.95, 26.16),
    (120.49, 26.37),
    (118.089, 24.479),
    (116.0, 24.0),
    (121.0, 27.0),
]


@pytest.mark.parametrize(("lng", "lat"), INSIDE)
def test_contains_places_the_app_serves(lng, lat):
    assert contains(lng, lat) is True


@pytest.mark.parametrize(("lng", "lat"), OUTSIDE)
def test_contains_rejects_points_outside_the_box(lng, lat):
    assert contains(lng, lat) is False


def test_bbox_string_is_min_lng_min_lat_max_lng_max_lat():
    assert bbox_string() == "120.0,21.85,122.06,25.35"


@pytest.fixture
def client(tmp_path, monkeypatch):
    cache = _write_cache(tmp_path / "cache")
    monkeypatch.setenv("TRN_CACHE_DIR", str(cache))
    with TestClient(app) as c:
        yield c


@pytest.mark.parametrize(("lng", "lat"), INSIDE)
def test_snap_check_accepts_places_inside_the_coverage_box(client, lng, lat):
    response = _check(client, [_point("p", lng, lat)])
    assert response.status_code == 200


@pytest.mark.parametrize(("lng", "lat"), OUTSIDE)
def test_snap_check_rejects_places_outside_taiwan_island(client, lng, lat):
    response = _check(client, [_point("p", lng, lat)])
    assert response.status_code == 422
