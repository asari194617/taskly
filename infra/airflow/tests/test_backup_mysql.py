import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch


DAGS = Path(__file__).resolve().parents[1] / "dags"


class BackupDagTest(unittest.TestCase):
    def test_dag_outcomes_and_callbacks(self):
        # Airflow caches its database configuration at import time. Start a
        # fresh process with an empty SQLite database and just the backup DAG.
        with tempfile.TemporaryDirectory() as home:
            dags = Path(home) / "dags"
            dags.mkdir()
            for filename in ("backup_mysql.py", "common.py"):
                shutil.copyfile(DAGS / filename, dags / filename)
            # Retain the Python user site from the Airflow image while isolating
            # all Airflow configuration and integration credentials.
            env = {
                key: os.environ[key]
                for key in ("PATH", "HOME", "PYTHONPATH", "PYTHONUSERBASE")
                if key in os.environ
            }
            env.update({
                "AIRFLOW_HOME": home,
                "AIRFLOW__CORE__LOAD_EXAMPLES": "False",
                "AIRFLOW__LOGGING__LOGGING_LEVEL": "ERROR",
            })
            result = subprocess.run(
                [sys.executable, __file__, "--matrix"],
                env=env, capture_output=True, text=True, timeout=120,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def run_matrix(self):
        from airflow.utils import db

        sys.path.insert(0, str(Path(os.environ["AIRFLOW_HOME"]) / "dags"))
        from backup_mysql import dag

        db.initdb()
        for day, (app_ok, metadata_ok) in enumerate(
            ((True, True), (True, False), (False, True), (False, False)), start=1
        ):
            with self.subTest(app_ok=app_ok, metadata_ok=metadata_ok):
                expected_tasks = {}
                for task_id, ok in (("run_backup", app_ok), ("run_metadata_backup", metadata_ok)):
                    task = dag.get_task(task_id)
                    task.bash_command = "exit 0" if ok else "exit 1"
                    task.retries = 0
                    expected_tasks[task_id] = "success" if ok else "failed"
                succeeded = app_ok and metadata_ok
                with patch("common._send_discord_embed") as notify:
                    run = dag.test(logical_date=datetime(2025, 1, day, tzinfo=timezone.utc))
                self.assertEqual(
                    {ti.task_id: ti.state for ti in run.get_task_instances()}, expected_tasks
                )
                state = "success" if succeeded else "failed"
                title = "Airflow DAG succeeded" if succeeded else "Airflow DAG failed"
                self.assertEqual((run.state, [call.args[0] for call in notify.call_args_list]), (state, [title]))


if __name__ == "__main__":
    if sys.argv[1:] == ["--matrix"]:
        unittest.main(argv=[sys.argv[0], "BackupDagTest.run_matrix"])
    else:
        unittest.main()
