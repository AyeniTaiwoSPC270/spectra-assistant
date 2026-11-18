"""Run the service: `python -m audio_service`.

Bound to localhost by default: this service has no auth and must not be
exposed to the internet.
"""

from __future__ import annotations

import os

import uvicorn

from .main import create_app


def main() -> None:
    host = os.environ.get("AUDIO_HOST", "127.0.0.1")
    port = int(os.environ.get("AUDIO_PORT", "8099"))
    uvicorn.run(create_app(), host=host, port=port, workers=1)


if __name__ == "__main__":
    main()
