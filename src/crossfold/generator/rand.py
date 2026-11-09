"""Deterministic random streams keyed by seed and context."""

import hashlib
import math
import random


def stable_hash(*parts: object) -> int:
    """Hash parts to a 64-bit int that is stable across processes and Python runs."""
    data = "\x1f".join(str(p) for p in parts).encode()
    return int.from_bytes(hashlib.blake2b(data, digest_size=8).digest(), "big")


def short_id(*parts: object, length: int = 5) -> str:
    """Kubernetes-style lowercase suffix derived from parts."""
    alphabet = "bcdfghjklmnpqrstvwxz2456789"
    n = stable_hash(*parts)
    out = []
    for _ in range(length):
        n, r = divmod(n, len(alphabet))
        out.append(alphabet[r])
    return "".join(out)


def stream(seed: int, *parts: object) -> random.Random:
    """Independent random stream for one (seed, context) pair."""
    return random.Random(stable_hash(seed, *parts))


def poisson(rng: random.Random, lam: float) -> int:
    """Poisson draw; exact for small means, normal approximation for large ones."""
    if lam <= 0:
        return 0
    if lam > 60:
        return max(0, round(rng.gauss(lam, math.sqrt(lam))))
    limit, k, p = math.exp(-lam), 0, rng.random()
    while p > limit:
        k += 1
        p *= rng.random()
    return k


def hex_id(rng: random.Random, nbits: int) -> str:
    """Random lowercase hex id of nbits (128 for trace ids, 64 for span ids)."""
    return f"{rng.getrandbits(nbits):0{nbits // 4}x}"
