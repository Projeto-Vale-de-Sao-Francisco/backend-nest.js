"""Local validation against the unchanged model and FastAPI, using loopback only.

Run with the isolated environment's Python. No training or external services.
Uses the standard library for HTTP so no test-only dependency is added to runtime.
"""

import hashlib
import http.client
import importlib
import json
import math
import os
import secrets
import socket
import threading
import time
import unittest
import warnings
from unittest.mock import patch
from importlib.metadata import version
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

import pandas as pd
import uvicorn
from sklearn.exceptions import InconsistentVersionWarning


BASE_DIR = Path(__file__).resolve().parent
MODEL_SHA256 = "2ce1b52ddb436511c6c53b394fd116520cbd9beebaf41a96f76ede82f0824834"
MAIN_SHA256 = "ec38788f8aed4f2e33846bbe190680adfdeefda88c0926c57638adf7d69d76e0"
REQUIRED = {
    "variety": "Syrah",
    "acidity_ph": 3.4,
    "sugar_content_brix": 20.5,
    "berry_size_mm": 18.5,
}
OPTIONAL = {
    "cluster_weight_g": 150.0,
    "sun_exposure_hours": 8.0,
    "soil_moisture_percent": 40.0,
    "rainfall_mm": 10.0,
}


class RuntimeValidation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Fail before deserializing if the trusted artifact or API was changed.
        for path, expected in [
            (BASE_DIR / "models" / "qualidade_uva_pipeline.joblib", MODEL_SHA256),
            (BASE_DIR / "main.py", MAIN_SHA256),
        ]:
            if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
                raise AssertionError(f"Unexpected change to {path.name}")
        if version("scikit-learn") != "1.6.1":
            raise AssertionError("Validation requires scikit-learn 1.6.1")
        with warnings.catch_warnings():
            warnings.simplefilter("error", InconsistentVersionWarning)
            cls.api = importlib.import_module("main")

        # Ephemeral test key, never printed or written to a file/.env.
        cls.api_key = secrets.token_urlsafe(32)
        cls.test_environment = patch.dict(os.environ, {"GRAPE_QUALITY_API_KEY": cls.api_key})
        cls.test_environment.start()
        cls.addClassCleanup(cls.test_environment.stop)

        cls.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        cls.sock.bind(("127.0.0.1", 0))
        cls.sock.listen(128)
        cls.base_url = f"http://127.0.0.1:{cls.sock.getsockname()[1]}"
        cls.client = build_opener(ProxyHandler({}))
        cls.server = uvicorn.Server(uvicorn.Config(
            cls.api.app, host="127.0.0.1", loop="asyncio", http="h11",
            lifespan="on", log_level="warning", access_log=False,
        ))
        cls.thread = threading.Thread(
            target=cls.server.run, kwargs={"sockets": [cls.sock]}, daemon=True,
        )
        cls.thread.start()
        deadline = time.monotonic() + 20
        while not cls.server.started:
            if not cls.thread.is_alive() or time.monotonic() >= deadline:
                cls.server.should_exit = True
                cls.thread.join(timeout=5)
                cls.sock.close()
                raise AssertionError("FastAPI did not start locally")
            time.sleep(0.02)

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True
        cls.thread.join(timeout=10)
        cls.sock.close()
        if cls.thread.is_alive():
            raise AssertionError("Local validation server did not stop")

    def request(self, path, body=None, key=True):
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if key is not None:
            headers["x-ml-api-key"] = self.api_key if key is True else key
        request = Request(self.base_url + path, data=data,
                          headers=headers)
        try:
            response = self.client.open(request, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.loads(response.read())

    def assert_prediction(self, body):
        status, response = self.request("/predict/grape-quality", body)
        self.assertEqual(status, 200, response)
        self.assertEqual(set(response), {"quality_score", "quality_category"})
        self.assertIsInstance(response["quality_score"], (int, float))
        self.assertTrue(math.isfinite(response["quality_score"]))
        self.assertIn(response["quality_category"], ["Low", "Medium", "High", "Premium"])
        # Compare to the REAL pipeline, not fixtures or invented predictions.
        frame = pd.DataFrame([self.api.GrapeQualityInput(**body).model_dump()])
        raw_score = float(self.api.modelo.predict(frame)[0])
        self.assertEqual(response["quality_score"], round(raw_score, 2))
        self.assertEqual(response["quality_category"], self.api.classificar_qualidade(raw_score))
        print(json.dumps({"entrada": body, "resposta_real": response}, ensure_ascii=False))
        return response

    def test_startup_and_openapi(self):
        status, body = self.request("/")
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "online")
        status, schema = self.request("/openapi.json")
        self.assertEqual(status, 200)
        self.assertIn("post", schema["paths"]["/predict/grape-quality"])
        required = schema["components"]["schemas"]["GrapeQualityInput"]["required"]
        self.assertEqual(set(required), set(REQUIRED))

    def test_required_fields_only(self):
        self.assert_prediction(REQUIRED)

    def test_healthz_without_credentials(self):
        status, body = self.request("/healthz", key=None)
        self.assertEqual(status, 200)
        self.assertEqual(body, {"status": "ok"})

    def test_missing_or_invalid_key_never_runs_model(self):
        wrong_same_length = ("a" if self.api_key[0] != "a" else "b") + self.api_key[1:]
        with patch.object(self.api.modelo, "predict") as predict:
            for key in [None, "", "invalid", wrong_same_length]:
                with self.subTest(case="absent" if key is None else "invalid"):
                    status, body = self.request("/predict/grape-quality", REQUIRED, key=key)
                    self.assertEqual(status, 401)
                    self.assertEqual(body, {"detail": "Não autorizado"})
            predict.assert_not_called()

    def test_missing_configuration_fails_closed_and_healthz_not_ready(self):
        with patch.object(self.api.modelo, "predict") as predict:
            for key in [None, "", "   "]:
                with patch.dict(os.environ):
                    if key is None:
                        os.environ.pop("GRAPE_QUALITY_API_KEY", None)
                    else:
                        os.environ["GRAPE_QUALITY_API_KEY"] = key
                    for route, body in [("/predict/grape-quality", REQUIRED), ("/healthz", None)]:
                        status, response = self.request(route, body)
                        self.assertEqual(status, 503)
                        self.assertEqual(response, {"detail": "Serviço indisponível"})
            predict.assert_not_called()

    def test_duplicate_keys_are_rejected_without_model_execution(self):
        data = json.dumps(REQUIRED).encode("utf-8")
        connection = http.client.HTTPConnection("127.0.0.1", self.sock.getsockname()[1], timeout=10)
        try:
            with patch.object(self.api.modelo, "predict") as predict:
                connection.putrequest("POST", "/predict/grape-quality")
                connection.putheader("Content-Type", "application/json")
                connection.putheader("Content-Length", str(len(data)))
                connection.putheader("x-ml-api-key", self.api_key)
                connection.putheader("x-ml-api-key", self.api_key)
                connection.endheaders(data)
                response = connection.getresponse()
                self.assertEqual(response.status, 401)
                self.assertEqual(json.loads(response.read()), {"detail": "Não autorizado"})
                predict.assert_not_called()
        finally:
            connection.close()

    def test_key_uses_constant_time_comparison(self):
        with patch.object(self.api.secrets, "compare_digest", wraps=secrets.compare_digest) as compare:
            self.assert_prediction(REQUIRED)
            self.assertEqual(compare.call_count, 1)
            self.assertTrue(all(isinstance(value, bytes) for value in compare.call_args.args))

    def test_all_optional_fields(self):
        self.assert_prediction({**REQUIRED, **OPTIONAL})

    def test_explicit_null_optionals_match_omitted(self):
        omitted = self.assert_prediction(REQUIRED)
        explicit = self.assert_prediction({**REQUIRED, **dict.fromkeys(OPTIONAL)})
        self.assertEqual(omitted, explicit)

    def test_invalid_inputs(self):
        invalid = [(f"missing_{field}", {k: v for k, v in REQUIRED.items() if k != field})
                   for field in REQUIRED]
        for field, value in [
            ("variety", None), ("acidity_ph", -0.1), ("acidity_ph", 14.1),
            ("sugar_content_brix", -0.1), ("sugar_content_brix", 100.1),
            ("berry_size_mm", 0), ("berry_size_mm", "invalid"),
            ("cluster_weight_g", 0), ("sun_exposure_hours", -0.1),
            ("sun_exposure_hours", 24.1), ("soil_moisture_percent", -0.1),
            ("soil_moisture_percent", 100.1), ("rainfall_mm", -0.1),
        ]:
            invalid.append((f"invalid_{field}_{value}", {**REQUIRED, field: value}))
        for label, body in invalid:
            with self.subTest(case=label):
                status, response = self.request("/predict/grape-quality", body)
                self.assertEqual(status, 422, response)
                self.assertIsInstance(response["detail"], list)
                self.assertNotIn("quality_score", response)
                self.assertNotIn("quality_category", response)
        print(f"Invalid inputs rejected with HTTP 422: {len(invalid)}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
