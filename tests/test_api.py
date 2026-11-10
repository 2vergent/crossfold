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
