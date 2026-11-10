from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from crossfold.api.app import create_app


def test_health_endpoint():
    app = create_app()
    client = TestClient(app)

    with patch("crossfold.api.app.client") as mock_client:
        mock_instance = MagicMock()
        mock_client.return_value = mock_instance
        response = client.get("/api/health")
        assert response.status_code == 200
        assert response.json() == {"ok": True}
        mock_instance.command.assert_called_with("SELECT 1")


def test_meta_endpoint():
    app = create_app()
    client = TestClient(app)

    with patch("crossfold.api.app.one") as mock_one, patch("crossfold.api.app.known_clusters") as mock_clusters:
        mock_one.return_value = {"first": 1000, "last": 2000}
        mock_clusters.return_value = [("harbor-prod", "production")]

        response = client.get("/api/meta")
        assert response.status_code == 200
        data = response.json()
        assert data["clusters"] == [{"name": "harbor-prod", "environment": "production"}]
        assert data["data"] == {"first": 1000, "last": 2000}


def test_features_endpoint():
    app = create_app()
    client = TestClient(app)

    with (
        patch("crossfold.api.core.known_clusters", return_value=[("harbor-prod", "production")]),
        patch("crossfold.api.features.rows") as mock_rows,
    ):
        mock_rows.side_effect = [
            [{"name": "Checkout", "display_name": "Checkout", "description": "Checkout flow", "team": "commerce"}],
            [{"feature": "Checkout", "name": "Place Order", "display_name": "Place Order", "description": "Place"}],
            [{"feature": "Checkout", "rps": 10.0, "error_rate": 0.01, "p95": 120.0}],
            [{"feature": "Checkout", "rps": 9.5, "error_rate": 0.005, "p95": 110.0}],
            [],
        ]
        response = client.get("/api/features?cluster=harbor-prod")
        assert response.status_code == 200
        data = response.json()
        assert len(data["features"]) == 1
        assert data["features"][0]["name"] == "Checkout"
        assert "downstream_services" in data["features"][0]


def test_errors_endpoint():
    app = create_app()
    client = TestClient(app)

    with (
        patch("crossfold.api.core.known_clusters", return_value=[("harbor-prod", "production")]),
        patch("crossfold.api.errors.rows") as mock_rows,
    ):
        mock_rows.return_value = [
            {
                "fingerprint": "fp123",
                "title": "TimeoutError: payments",
                "level": "error",
                "service": "payments",
                "release": "2026.11.10-1",
                "route": "POST /charges",
                "events": 42,
                "users": 15,
                "first_seen": 1000,
                "last_seen": 1500,
            }
        ]
        response = client.get("/api/errors?cluster=harbor-prod")
        assert response.status_code == 200
        data = response.json()
        assert len(data["errors"]) == 1
        assert data["errors"][0]["service"] == "payments"
        assert "impacted_features" in data["errors"][0]


def test_releases_endpoint():
    app = create_app()
    client = TestClient(app)

    with (
        patch("crossfold.api.core.known_clusters", return_value=[("harbor-prod", "production")]),
        patch("crossfold.api.releases.rows") as mock_rows,
        patch("crossfold.api.releases.one") as mock_one,
    ):
        mock_one.return_value = {"total": 1, "regressions": 1, "reverted": 1, "clean": 0}
        mock_rows.return_value = [
            {
                "cluster": "harbor-prod",
                "service": "payments",
                "release": "2026.11.09-1",
                "image": "registry.example/harbor/payments:2026.11.09-1",
                "deployed_at": 1000,
                "finished_at": 2000,
                "replaced_release": "2026.11.05-1",
                "reverted_at": 2000,
                "status": "reverted",
                "git_commit": "a1b2c3d4",
                "git_pr": 142,
                "git_branch": "main",
                "git_author": "priya.nair",
                "git_title": "refactor(payments): update checkout payment intent pipeline",
                "status_assessment": "regression",
                "score": 0.85,
                "baseline_requests": 10000.0,
                "baseline_error_rate": 0.005,
                "baseline_p95": 780.0,
                "release_requests": 500.0,
                "release_error_rate": 0.05,
                "release_p95": 1650.0,
                "error_factor": 10.0,
                "p95_factor": 2.1,
                "summary": "p95 latency increased 2.1x",
                "reasons": ["p95 latency increased 2.1x"],
                "incident_id": "inc-123",
            }
        ]
        response = client.get("/api/releases?cluster=harbor-prod")
        assert response.status_code == 200
        data = response.json()
        assert len(data["releases"]) == 1
        assert data["releases"][0]["service"] == "payments"
        assert data["releases"][0]["assessment"]["status"] == "regression"
        assert data["summary"]["regressions"] == 1
