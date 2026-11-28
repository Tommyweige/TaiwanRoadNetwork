"""The one coverage box: Taiwan, Penghu, Kinmen and Matsu."""

import pytest
from app.coverage import bbox_string, contains
from app.main import app
from fastapi.testclient import TestClient

from tests.test_snap_check import _check, _point, _write_cache

# lng, lat. Taipei, Kinmen, Matsu Nangan, Dongyin, Penghu, Lanyu.
INSIDE = [
    (121.517, 25.048),
    (118.32, 24.44),
    (119.95, 26.16),
    (120.49, 26.37),
    (119.57, 23.57),
    (121.55, 22.04),
]
OUTSIDE = [(116.0, 24.0), (121.0, 27.0)]


@pytest.mark.parametrize(("lng", "lat"), INSIDE)
def test_contains_places_the_app_serves(lng, lat):
    assert contains(lng, lat) is True


@pytest.mark.parametrize(("lng", "lat"), OUTSIDE)
def test_contains_rejects_points_outside_the_box(lng, lat):
    assert contains(lng, lat) is False


def test_bbox_string_is_min_lng_min_lat_max_lng_max_lat():
    assert bbox_string() == "117.5,21.5,122.5,26.5"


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
