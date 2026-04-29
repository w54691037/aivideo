import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from modules.image_generation import (
    DEFAULT_DREAMINA_ENDPOINT,
    resolve_image_provider,
    generate_image_bytes,
)


class TestImageGenerationConfig(unittest.TestCase):
    def test_resolve_image_provider_from_settings(self):
        settings = {
            "model_config": {"img_provider": "dreamina"},
            "image_provider": {"endpoint": "https://example.com/image-api"},
        }
        provider, endpoint, model_name = resolve_image_provider(project_id="p1", settings=settings)
        self.assertEqual(provider, "dreamina")
        self.assertEqual(endpoint, "https://example.com/image-api")
        self.assertEqual(model_name, "")

    def test_resolve_image_provider_from_env_fallback(self):
        with patch.dict(os.environ, {
            "MANGA_IMAGE_PROVIDER": "dreamina",
            "MANGA_IMAGE_API_ENDPOINT": "https://env.example.com/endpoint",
        }, clear=False):
            provider, endpoint, model_name = resolve_image_provider(project_id="", settings={})
        self.assertEqual(provider, "dreamina")
        self.assertEqual(endpoint, "https://env.example.com/endpoint")
        self.assertEqual(model_name, "")

    def test_resolve_image_provider_uses_default_endpoint(self):
        provider, endpoint, model_name = resolve_image_provider(project_id="", settings={})
        self.assertEqual(provider, "dreamina")
        self.assertEqual(endpoint, DEFAULT_DREAMINA_ENDPOINT)
        self.assertEqual(model_name, "")


class TestImageGenerationRuntime(unittest.IsolatedAsyncioTestCase):
    async def test_generate_image_bytes_rejects_unsupported_provider(self):
        with self.assertRaises(HTTPException) as ctx:
            await generate_image_bytes(
                prompt="test",
                img_api_key="k",
                provider="unsupported-provider",
            )
        self.assertEqual(ctx.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
