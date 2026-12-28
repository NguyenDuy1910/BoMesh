"""The address of a public or invited link: the share's ID, encrypted.

``/s/{token}`` must be impossible to guess, tell nothing about what it opens,
and read the same every time its owner copies it. The token is therefore the
share's ID under deterministic authenticated encryption (AES-SIV), with a key
derived from the deployment's secret: nothing secret is stored with the share,
a token that was not made here never decrypts, and the share's own ID, which
the API names, opens nothing. Replacing the deployment's secret ends every link.
"""

from __future__ import annotations

import base64
import binascii
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESSIV
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

_PURPOSE = b"bomesh:share-link:v1"
#: AES-256-SIV takes two 256-bit keys.
_KEY_BYTES = 64


class ShareLinks:
    """Seals share IDs into link tokens and opens them again."""

    def __init__(self, secret: bytes) -> None:
        key = HKDF(algorithm=hashes.SHA256(), length=_KEY_BYTES, salt=None, info=_PURPOSE).derive(secret)
        self._cipher = AESSIV(key)

    def token(self, share_id: UUID) -> str:
        sealed = self._cipher.encrypt(share_id.bytes, [_PURPOSE])
        return base64.urlsafe_b64encode(sealed).decode("ascii").rstrip("=")

    def share_id(self, token: str) -> UUID | None:
        """The share ``token`` was made for, or ``None`` when it is no link token."""
        try:
            sealed = base64.b64decode(token + "=" * (-len(token) % 4), altchars=b"-_", validate=True)
            return UUID(bytes=self._cipher.decrypt(sealed, [_PURPOSE]))
        except (binascii.Error, InvalidTag, ValueError):
            return None


__all__ = ["ShareLinks"]
