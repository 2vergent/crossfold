"""Product map: feature taxonomy, trace attribution, and feature rollups."""

import logging

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE
from crossfold.generator.world import World, load_world

log = logging.getLogger("crossfold.jobs.product_map")

FEATURE_DEFINITIONS = [
    {
        "name": "Browse and search",
        "display_name": "Browse & Search",
        "description": "Product discovery, home page, search queries and recommendations",
        "team": "discovery",
        "sub_features": [
            ("Home", "Home feed and curated collections"),
            ("Catalog", "Product listings and product detail views"),
            ("Search", "Product search and filter queries"),
            ("Recommendations", "Personalized recommendations"),
        ],
    },
    {
        "name": "Cart",
        "display_name": "Shopping Cart",
        "description": "Cart management, adding items and quantity adjustments",
        "team": "commerce",
        "sub_features": [
            ("View Cart", "Viewing current cart state"),
            ("Manage Items", "Adding, updating or removing cart items"),
        ],
    },
    {
        "name": "Checkout",
        "display_name": "Checkout & Payments",
        "description": "Checkout completion, payments and order placement",
        "team": "commerce",
        "sub_features": [
            ("Place Order", "Initiating and authorizing checkout"),
            ("Order Processing", "Background order processing and reservation"),
        ],
    },
    {
        "name": "Order tracking",
        "display_name": "Order Tracking",
        "description": "Post-purchase order status, delivery progress and SMS notifications",
        "team": "fulfillment",
        "sub_features": [
            ("Order Status", "Order details and history"),
            ("Live Tracking", "Courier location and live ETA tracking"),
            ("Notifications", "Customer delivery alerts and dispatch notifications"),
        ],
    },
    {
        "name": "Account",
        "display_name": "User Account & Auth",
        "description": "User authentication, profile and session management",
        "team": "platform",
        "sub_features": [
            ("Authentication", "User login, token issuance and verification"),
        ],
    },
    {
        "name": "Promotions",
        "display_name": "Promotions & Discounts",
        "description": "Coupon code application and promotional campaign pricing",
        "team": "growth",
        "sub_features": [
            ("Discounts", "Promo code validation and price deductions"),
        ],
    },
]

ROUTE_SUB_FEATURE_MAP = {
    ("gateway", "GET /api/home"): ("Browse and search", "Home"),
    ("gateway", "GET /api/products"): ("Browse and search", "Catalog"),
    ("gateway", "GET /api/products/{id}"): ("Browse and search", "Catalog"),
    ("gateway", "GET /api/search"): ("Browse and search", "Search"),
    ("gateway", "GET /api/recommendations"): ("Browse and search", "Recommendations"),
    ("gateway", "GET /api/cart"): ("Cart", "View Cart"),
    ("gateway", "POST /api/cart/items"): ("Cart", "Manage Items"),
    ("gateway", "POST /api/checkout"): ("Checkout", "Place Order"),
    ("order-worker", "order.created"): ("Checkout", "Order Processing"),
    ("gateway", "GET /api/orders/{id}"): ("Order tracking", "Order Status"),
    ("gateway", "GET /api/orders/{id}/tracking"): ("Order tracking", "Live Tracking"),
    ("notify-worker", "notification.send"): ("Order tracking", "Notifications"),
    ("gateway", "POST /api/auth/login"): ("Account", "Authentication"),
    ("gateway", "POST /api/promotions/apply"): ("Promotions", "Discounts"),
}


def seed_product_map(client: Client, world: World | None = None, db: str = DATABASE) -> None:
    """Populate feature, sub_feature, feature_route and flow tables."""
    if world is None:
        world = load_world()

    # Features and sub-features
    feature_rows = []
    sub_feature_rows = []
    for f in FEATURE_DEFINITIONS:
        feature_rows.append([f["name"], f["display_name"], f["description"], f["team"]])
        for sname, sdesc in f["sub_features"]:
            sub_feature_rows.append([f["name"], sname, sname, sdesc])

    client.insert(f"{db}.feature", feature_rows, column_names=["name", "display_name", "description", "team"])
    client.insert(
        f"{db}.sub_feature",
        sub_feature_rows,
        column_names=["feature", "name", "display_name", "description"],
    )

    # Routes to features for all clusters
    route_rows = []
    flow_rows = []
    clusters = list(world.clusters.keys())

    for cluster in clusters:
        for (svc, route_name), (feat, sub_feat) in ROUTE_SUB_FEATURE_MAP.items():
            method = route_name.split()[0] if " " in route_name else "POST"
            route_rows.append([cluster, svc, method, route_name, feat, sub_feat])

    client.insert(
        f"{db}.feature_route",
        route_rows,
        column_names=["cluster", "service", "method", "route", "feature", "sub_feature"],
    )

    # Core user flows
    for (svc, route_name), (feat, sub_feat) in ROUTE_SUB_FEATURE_MAP.items():
        flow_name = f"{feat.lower().replace(' ', '_')}_{sub_feat.lower().replace(' ', '_')}"
        method = route_name.split()[0] if " " in route_name else "POST"
        kind = "worker" if "worker" in svc else "interactive"
        flow_rows.append([flow_name, sub_feat, feat, sub_feat, svc, route_name, method, kind])

    client.insert(
        f"{db}.flow",
        flow_rows,
        column_names=[
            "name",
            "display_name",
            "feature",
            "sub_feature",
            "entry_service",
            "entry_route",
            "entry_method",
            "kind",
        ],
    )
    log.info("seeded %d features and %d routes", len(feature_rows), len(route_rows))


def run_feature_rollups(
    client: Client, cluster: str, a: int, b: int, db: str = DATABASE, raw_db: str = DATABASE
) -> None:
    """Attribute spans to features and build per-minute feature rollups in [a, b)."""
    window = f"s.cluster = '{cluster}' AND s.ts >= toDateTime({a}) AND s.ts < toDateTime({b})"
    latency_state = (
        "quantilesTDigestWeightedState(0.5, 0.95, 0.99)(s.duration_ms, toUInt32(greatest(1, round(s.sample_weight))))"
    )

    # 1. Attribute root spans to trace_feature
    client.command(f"""
        INSERT INTO {db}.trace_feature (trace_id, started_at, cluster, root_service, root_route,
                                        feature, sub_feature, flow, status, duration_ms, sample_weight)
        SELECT s.trace_id, s.ts AS started_at, s.cluster, s.service AS root_service, s.route AS root_route,
               fr.feature, fr.sub_feature,
               concat(lower(replace(fr.feature, ' ', '_')), '_', lower(replace(fr.sub_feature, ' ', '_'))) AS flow,
               s.status, s.duration_ms, s.sample_weight
        FROM {raw_db}.span AS s FINAL
        INNER JOIN {db}.feature_route AS fr FINAL
            ON s.cluster = fr.cluster AND s.service = fr.service AND s.route = fr.route
        WHERE {window} AND s.is_trace_root = 1
    """)

    # 2. Build feature_1m rollups
    client.command(f"""
        INSERT INTO {db}.feature_1m (m, cluster, feature, sub_feature, requests, failed,
                                     errors_5xx, errors_4xx, duration_sum, latency, users)
        SELECT toStartOfMinute(s.ts) AS m, s.cluster, fr.feature, fr.sub_feature,
               sum(s.sample_weight) AS requests,
               sumIf(s.sample_weight, s.status = 'error') AS failed,
               sumIf(s.sample_weight, s.http_status >= 500) AS errors_5xx,
               sumIf(s.sample_weight, s.http_status >= 400 AND s.http_status < 500) AS errors_4xx,
               sum(s.duration_ms * s.sample_weight) AS duration_sum,
               {latency_state} AS latency,
               uniqStateIf(s.user_id, s.user_id != '') AS users
        FROM {raw_db}.span AS s FINAL
        INNER JOIN {db}.feature_route AS fr FINAL
            ON s.cluster = fr.cluster AND s.service = fr.service AND s.route = fr.route
        WHERE {window} AND s.is_trace_root = 1
        GROUP BY m, s.cluster, fr.feature, fr.sub_feature
    """)


def get_feature_downstream_map(world: World | None = None) -> dict[str, set[str]]:
    """Map each feature to all services called along its routes."""
    if world is None:
        world = load_world()

    feature_services: dict[str, set[str]] = {f["name"]: set() for f in FEATURE_DEFINITIONS}

    def walk_calls(service_name: str, route_name: str, visited: set[tuple[str, str]], target_set: set[str]):
        key = (service_name, route_name)
        if key in visited:
            return
        visited.add(key)
        svc = world.services.get(service_name)
        if not svc:
            return
        route = svc.routes.get(route_name)
        if not route:
            return
        for call in route.calls:
            if not call.external and call.to in world.services:
                target_set.add(call.to)
                walk_calls(call.to, call.route, visited, target_set)

    for (svc, route_name), (feat, _) in ROUTE_SUB_FEATURE_MAP.items():
        feature_services[feat].add(svc)
        walk_calls(svc, route_name, set(), feature_services[feat])

    return feature_services
