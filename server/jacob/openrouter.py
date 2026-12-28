"""Shared transport limits for single, non-streaming model answers."""

import asyncio

import httpx

MAX_REPLY_BYTES = 64 * 1024


async def request_answer(
    client: httpx.AsyncClient, url: str, body: dict, key: str, timeout: float
) -> bytes:
    headers = {"Authorization": f"Bearer {key}", "Accept-Encoding": "identity"}
    async with (
        asyncio.timeout(timeout),
        client.stream(
            "POST", url, json=body, headers=headers, timeout=timeout, follow_redirects=False
        ) as response,
    ):
        response.raise_for_status()
        if response.headers.get("content-encoding", "identity").lower() != "identity":
            raise ValueError("unexpected response encoding")
        data = bytearray()
        async for chunk in response.aiter_bytes():
            if len(data) + len(chunk) > MAX_REPLY_BYTES:
                raise ValueError("oversized model reply")
            data.extend(chunk)
        return bytes(data)
