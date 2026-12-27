import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from server.solver import build_report, find_clashes, generate, normalize_input, room_fits, to_csv

BASE = {
    "days": ["السبت", "الأحد", "الاثنين"],
    "slots": ["08:30", "10:00", "11:30"],
    "rooms": [
        {"id": "r1", "name": "قاعة 101", "capacity": 60, "kind": "lecture"},
        {"id": "r2", "name": "قاعة 102", "capacity": 40, "kind": "lecture"},
        {"id": "r3", "name": "معمل 1", "capacity": 30, "kind": "lab"},
    ],
    "courses": [
        {"id": "c1", "name": "شبكات", "instructor": "د. أحمد", "students": 50, "sessions": 2, "kind": "lecture"},
        {"id": "c2", "name": "برمجة", "instructor": "د. منى", "students": 25, "sessions": 1, "kind": "lab"},
        {"id": "c3", "name": "رياضة", "instructor": "د. سامي", "students": 35, "sessions": 1, "kind": "lecture"},
    ],
}


class NormalizeTest(unittest.TestCase):
    def test_defaults(self):
        model = normalize_input({"rooms": [{"name": "قاعة"}], "courses": [{"name": "مادة"}]})
        self.assertEqual(len(model["days"]), 5)
        self.assertEqual(len(model["slots"]), 5)
        self.assertEqual(model["rooms"][0]["capacity"], 30)
        self.assertEqual(model["courses"][0]["sessions"], 1)

    def test_unknown_kind_becomes_lecture(self):
        model = normalize_input({"rooms": [{"kind": "weird"}], "courses": []})
        self.assertEqual(model["rooms"][0]["kind"], "lecture")


class FitTest(unittest.TestCase):
    def test_capacity(self):
        self.assertFalse(room_fits({"students": 45, "kind": "lecture"}, {"capacity": 40, "kind": "lecture"}))
        self.assertTrue(room_fits({"students": 45, "kind": "lecture"}, {"capacity": 60, "kind": "lecture"}))

    def test_lab_needs_lab(self):
        self.assertFalse(room_fits({"students": 10, "kind": "lab"}, {"capacity": 200, "kind": "lecture"}))
        self.assertTrue(room_fits({"students": 10, "kind": "lab"}, {"capacity": 20, "kind": "lab"}))


class GenerateTest(unittest.TestCase):
    def test_everything_placed(self):
        result = generate(BASE)
        self.assertEqual(len(result["assignments"]), 4)
        self.assertEqual(result["unplaced"], [])

    def test_no_room_clash(self):
        result = generate(BASE)
        clashes = [clash for clash in find_clashes(result["assignments"]) if clash["kind"] == "room"]
        self.assertEqual(clashes, [])

    def test_no_teacher_clash(self):
        result = generate(BASE)
        clashes = [clash for clash in find_clashes(result["assignments"]) if clash["kind"] == "teacher"]
        self.assertEqual(clashes, [])

    def test_lab_course_in_lab(self):
        result = generate(BASE)
        lab = [entry for entry in result["assignments"] if entry["course"]["id"] == "c2"][0]
        self.assertEqual(lab["room"]["kind"], "lab")

    def test_capacity_respected(self):
        for entry in generate(BASE)["assignments"]:
            self.assertGreaterEqual(entry["room"]["capacity"], entry["course"]["students"])

    def test_course_spread_over_days(self):
        sessions = [entry for entry in generate(BASE)["assignments"] if entry["course"]["id"] == "c1"]
        self.assertNotEqual(sessions[0]["day"], sessions[1]["day"])

    def test_deterministic(self):
        first = [(entry["day"], entry["slot"], entry["room"]["id"]) for entry in generate(BASE)["assignments"]]
        second = [(entry["day"], entry["slot"], entry["room"]["id"]) for entry in generate(BASE)["assignments"]]
        self.assertEqual(first, second)

    def test_impossible_reports_reason(self):
        result = generate(
            {
                "days": ["السبت"],
                "slots": ["08:30"],
                "rooms": [{"id": "r1", "name": "قاعة", "capacity": 10, "kind": "lecture"}],
                "courses": [{"id": "c1", "name": "شبكات", "instructor": "د. أحمد", "students": 50, "sessions": 1}],
            }
        )
        self.assertEqual(result["assignments"], [])
        self.assertEqual(len(result["unplaced"]), 1)
        self.assertIn("قاعة", result["unplaced"][0]["reason"])

    def test_crowded_day_leaves_sessions_unplaced(self):
        result = generate(
            {
                "days": ["السبت"],
                "slots": ["08:30"],
                "rooms": [{"id": "r1", "name": "قاعة", "capacity": 60, "kind": "lecture"}],
                "courses": [
                    {"id": "c1", "name": "أ", "instructor": "د. أحمد", "students": 20, "sessions": 2},
                    {"id": "c2", "name": "ب", "instructor": "د. منى", "students": 20, "sessions": 1},
                ],
            }
        )
        self.assertEqual(len(result["assignments"]), 1)
        self.assertEqual(len(result["unplaced"]), 2)

    def test_slots_spread_within_a_day(self):
        result = generate(
            {
                "days": ["السبت"],
                "slots": ["08:30", "10:00", "11:30", "13:00"],
                "rooms": [{"id": "r1", "name": "قاعة", "capacity": 60, "kind": "lecture"}],
                "courses": [
                    {"id": "c%d" % index, "name": "م%d" % index, "instructor": "د. %d" % index, "students": 20}
                    for index in range(4)
                ],
            }
        )
        slots = {entry["slot"] for entry in result["assignments"]}
        self.assertEqual(len(slots), 4)


class ReportTest(unittest.TestCase):
    def test_unused_room_listed(self):
        result = generate(
            {
                "days": ["السبت"],
                "slots": ["08:30"],
                "rooms": [
                    {"id": "r1", "name": "قاعة 101", "capacity": 60, "kind": "lecture"},
                    {"id": "r2", "name": "قاعة 102", "capacity": 60, "kind": "lecture"},
                ],
                "courses": [{"id": "c1", "name": "شبكات", "instructor": "د. أحمد", "students": 20, "sessions": 1}],
            }
        )
        self.assertEqual(len(result["report"]["unused_rooms"]), 1)

    def test_usage_between_zero_and_one(self):
        usage = generate(BASE)["report"]["room_usage"]
        self.assertGreater(usage, 0)
        self.assertLessEqual(usage, 1)

    def test_teacher_load_counted(self):
        teachers = generate(BASE)["report"]["teachers"]
        teacher = [entry for entry in teachers if entry["instructor"] == "د. أحمد"][0]
        self.assertEqual(teacher["sessions"], 2)

    def test_clash_detection(self):
        model = normalize_input(BASE)
        course = model["courses"][0]
        room = model["rooms"][0]
        clashes = find_clashes(
            [
                {"course": course, "session": 1, "day": "السبت", "slot": "08:30", "room": room},
                {"course": course, "session": 2, "day": "السبت", "slot": "08:30", "room": room},
            ]
        )
        self.assertEqual(len(clashes), 2)

    def test_empty_report(self):
        report = build_report(normalize_input({"rooms": [], "courses": []}), [])
        self.assertEqual(report["sessions"], 0)
        self.assertEqual(report["clashes"], [])


class CsvTest(unittest.TestCase):
    def test_header_and_rows(self):
        result = generate(BASE)
        rows = to_csv(result["assignments"]).split("\n")
        self.assertEqual(len(rows), len(result["assignments"]) + 1)
        self.assertIn("اليوم", rows[0])

    def test_commas_quoted(self):
        model = normalize_input({"rooms": [{"name": "قاعة"}], "courses": [{"name": "شبكات, متقدمة"}]})
        csv = to_csv([{"course": model["courses"][0], "session": 1, "day": "السبت", "slot": "08:30", "room": model["rooms"][0]}])
        self.assertIn('"شبكات, متقدمة"', csv)


class CliTest(unittest.TestCase):
    def test_cli_writes_csv(self):
        from server.cli import main

        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "input.json")
            target = os.path.join(folder, "out.csv")
            with open(source, "w", encoding="utf-8") as handle:
                json.dump(BASE, handle, ensure_ascii=False)
            code = main([source, "--csv", target])
            self.assertEqual(code, 0)
            with open(target, encoding="utf-8") as handle:
                content = handle.read()
            self.assertIn("اليوم", content)

    def test_cli_returns_one_when_sessions_are_unplaced(self):
        from server.cli import main

        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "input.json")
            with open(source, "w", encoding="utf-8") as handle:
                json.dump(
                    {
                        "days": ["السبت"],
                        "slots": ["08:30"],
                        "rooms": [{"name": "قاعة", "capacity": 5, "kind": "lecture"}],
                        "courses": [{"name": "شبكات", "instructor": "د. أحمد", "students": 90}],
                    },
                    handle,
                    ensure_ascii=False,
                )
            self.assertEqual(main([source]), 1)


class ApiTest(unittest.TestCase):
    def setUp(self):
        from server.app import create_app

        self.client = create_app().test_client()

    def test_health(self):
        self.assertEqual(self.client.get("/health").status_code, 200)

    def test_generate(self):
        response = self.client.post("/generate", json=BASE)
        body = response.get_json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(body["assignments"]), 4)
        self.assertEqual(body["report"]["clashes"], [])

    def test_rejects_missing_lists(self):
        self.assertEqual(self.client.post("/generate", json={"rooms": []}).status_code, 400)

    def test_rejects_empty_lists(self):
        self.assertEqual(self.client.post("/generate", json={"rooms": [], "courses": []}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
