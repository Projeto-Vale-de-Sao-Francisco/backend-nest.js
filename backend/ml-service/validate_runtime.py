"""Local validation against the unchanged model and FastAPI, using loopback only.

Run with the isolated environment's Python. No training or external services.
Uses the standard library for HTTP so no test-only dependency is added to runtime.
"""

import hashlib
import importlib
import json
import math
import socket
import threading
import time
import unittest
import warnings
from importlib.metadata import version
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

import pandas as pd
import uvicorn
from sklearn.exceptions import InconsistentVersionWarning


BASE_DIR = Path(__file__).resolve().parent
MODEL_SHA256 = "2ce1b52ddb436511c6c53b394fd116520cbd9beebaf41a96f76ede82f0824834"
MAIN_SHA256 = "d2e7597872716d80a85f325bd6678d42b7adff10b257f4adad1d7ea2ffbe3f4b"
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

    def request(self, path, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = Request(self.base_url + path, data=data,
                          headers={"Content-Type": "application/json"})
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
