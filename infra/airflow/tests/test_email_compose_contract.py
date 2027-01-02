import os
import sys
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dags"))
from day_shift_email_compose import compose_day_shift_email_via_grpc


class EmailComposeContractTest(unittest.TestCase):
    def test_day_shift(self):
        addr = os.getenv("EMAIL_COMPOSE_CONTRACT_ADDR")
        if not addr:
            self.skipTest("requires a running email-compose service")

        with mock.patch.dict(
            os.environ, {"EMAIL_COMPOSE_GRPC_ADDR": addr, "EMAIL_COMPOSE_GRPC_MAX_ATTEMPTS": "1"}
        ):
            subject, html, text = compose_day_shift_email_via_grpc(
                ["Alice", "Bob"],
                ["Assembly", "Cleanup"],
                "en",
                "Taskly",
            )

        self.assertEqual("Today's day shift", subject)
        for part in (html, text):
            for marker in (
                "Alice", "Bob", "Assembly", "Cleanup"
            ):
                self.assertIn(marker, part)


if __name__ == "__main__":
    unittest.main()
