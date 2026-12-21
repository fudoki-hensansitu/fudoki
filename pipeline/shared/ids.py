import hashlib
import uuid

NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, 'https://fudoki.dev/')


def uuid_of(name: str) -> str:
    return str(uuid.uuid5(NAMESPACE, name))


def content_id(material: str) -> str:
    return uuid_of(hashlib.sha256(material.encode()).hexdigest())
