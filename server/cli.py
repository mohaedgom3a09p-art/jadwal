import argparse
import json
import sys

from .solver import generate, to_csv


def build_parser():
    parser = argparse.ArgumentParser(prog="jadwal", description="Generate a clash-free weekly timetable from a JSON file.")
    parser.add_argument("input", help="JSON file with days, slots, rooms and courses.")
    parser.add_argument("--csv", dest="csv_path", default=None, help="Write the timetable as CSV.")
    parser.add_argument("--json", dest="json_path", default=None, help="Write the full result as JSON.")
    parser.add_argument("--no-repair", action="store_true", help="Skip the swap pass that rescues unplaced sessions.")
    return parser


def render(result):
    model = result["model"]
    lines = []
    lines.append("%d sessions placed, %d unplaced, %d clashes" % (
        len(result["assignments"]),
        len(result["unplaced"]),
        len(result["report"]["clashes"]),
    ))
    lines.append("")
    for day in model["days"]:
        rows = [entry for entry in result["assignments"] if entry["day"] == day]
        if not rows:
            continue
        lines.append(day)
        for entry in rows:
            lines.append(
                "  %-6s %-24s %-16s %s" % (
                    entry["slot"],
                    entry["course"]["name"],
                    entry["room"]["name"],
                    entry["course"]["instructor"],
                )
            )
        lines.append("")
    report = result["report"]
    lines.append("room usage %d%%" % round(report["room_usage"] * 100))
    for entry in report["rooms"]:
        lines.append("  %-16s %2d sessions  %3d%%" % (entry["room"]["name"], entry["sessions"], round(entry["usage"] * 100)))
    if report["unused_rooms"]:
        lines.append("unused rooms: %s" % ", ".join(room["name"] for room in report["unused_rooms"]))
    if report["idle_rooms"]:
        lines.append("rooms under 35%%: %s" % ", ".join(room["name"] for room in report["idle_rooms"]))
    for entry in result["unplaced"]:
        lines.append("unplaced: %s session %d (%s)" % (entry["course"]["name"], entry["index"] + 1, entry["reason"]))
    return "\n".join(lines)


def main(argv=None):
    args = build_parser().parse_args(argv)
    with open(args.input, "r", encoding="utf-8") as handle:
        data = json.load(handle)

    result = generate(data, repair=not args.no_repair)
    print(render(result))

    if args.csv_path:
        with open(args.csv_path, "w", encoding="utf-8") as handle:
            handle.write("\ufeff" + to_csv(result["assignments"]))
        print("csv written to %s" % args.csv_path)

    if args.json_path:
        payload = {
            "model": result["model"],
            "assignments": result["assignments"],
            "unplaced": result["unplaced"],
            "report": result["report"],
        }
        with open(args.json_path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
        print("json written to %s" % args.json_path)

    return 0 if not result["unplaced"] else 1


if __name__ == "__main__":
    sys.exit(main())
