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
