DEFAULT_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"]
DEFAULT_SLOTS = ["08:30", "10:00", "11:30", "13:00", "14:30"]


def normalize_input(data):
    days = [str(day) for day in data.get("days") or DEFAULT_DAYS]
    slots = [str(slot) for slot in data.get("slots") or DEFAULT_SLOTS]
    rooms = []
    for index, room in enumerate(data.get("rooms") or []):
        rooms.append(
            {
                "id": str(room.get("id") or "room-%d" % (index + 1)),
                "name": str(room.get("name") or "قاعة %d" % (index + 1)),
                "capacity": int(room.get("capacity") or 30),
                "kind": "lab" if room.get("kind") == "lab" else "lecture",
            }
        )
    courses = []
    for index, course in enumerate(data.get("courses") or []):
        courses.append(
            {
                "id": str(course.get("id") or "course-%d" % (index + 1)),
                "name": str(course.get("name") or "مادة %d" % (index + 1)),
                "instructor": str(course.get("instructor") or "غير محدد"),
                "students": int(course.get("students") or 30),
                "sessions": max(1, int(course.get("sessions") or 1)),
                "kind": "lab" if course.get("kind") == "lab" else "lecture",
                "max_per_day": max(1, int(course.get("maxPerDay") or 1)),
            }
        )
    return {"days": days, "slots": slots, "rooms": rooms, "courses": courses}


def room_fits(course, room):
    if course["kind"] == "lab" and room["kind"] != "lab":
        return False
    return room["capacity"] >= course["students"]


def build_units(courses):
    units = []
    for course in courses:
        for index in range(course["sessions"]):
            units.append({"course": course, "index": index})
    return units


def feasibility(model, course):
    return sum(
        1
        for _day in model["days"]
        for _slot in model["slots"]
        for room in model["rooms"]
        if room_fits(course, room)
    )


def generate(data, repair=True):
    model = normalize_input(data)
    used_room = set()
    used_teacher = set()
    per_day = {}
    day_totals = {}
    slot_totals = {}
    assignments = []
    unplaced = []

    units = sorted(
        build_units(model["courses"]),
        key=lambda unit: (
            feasibility(model, unit["course"]),
            -unit["course"]["students"],
            unit["course"]["name"],
        ),
    )

    def day_count(course_id, day):
        return per_day.get((day, course_id), 0)

    def candidates(course):
        options = []
        for day in model["days"]:
            for slot in model["slots"]:
                for room in model["rooms"]:
                    if not room_fits(course, room):
                        continue
                    if (day, slot, room["id"]) in used_room:
                        continue
                    if (day, slot, course["instructor"]) in used_teacher:
                        continue
                    load = day_count(course["id"], day)
                    options.append(
                        {
                            "day": day,
                            "slot": slot,
                            "room": room,
                            "tight": 1 if load >= course["max_per_day"] else 0,
                            "load": load,
                            "day_load": day_totals.get(day, 0),
                            "slot_load": slot_totals.get(slot, 0),
                        }
                    )
        options.sort(
            key=lambda option: (
                option["tight"],
                option["load"],
                option["day_load"],
                option["slot_load"],
                option["room"]["capacity"] - course["students"],
                model["days"].index(option["day"]),
                model["slots"].index(option["slot"]),
            )
        )
        return options

    for unit in units:
        course = unit["course"]
        options = candidates(course)
        if not options:
            unplaced.append(
                {
                    "course": course,
                    "index": unit["index"],
                    "reason": reason_for(model, course),
                }
            )
            continue
        chosen = options[0]
        used_room.add((chosen["day"], chosen["slot"], chosen["room"]["id"]))
        used_teacher.add((chosen["day"], chosen["slot"], course["instructor"]))
        per_day[(chosen["day"], course["id"])] = day_count(course["id"], chosen["day"]) + 1
        day_totals[chosen["day"]] = day_totals.get(chosen["day"], 0) + 1
        slot_totals[chosen["slot"]] = slot_totals.get(chosen["slot"], 0) + 1
        assignments.append(
            {
                "course": course,
                "session": unit["index"] + 1,
                "day": chosen["day"],
                "slot": chosen["slot"],
                "room": chosen["room"],
            }
        )

    if repair and unplaced:
        assignments, unplaced = try_repair(model, assignments, unplaced)

    return {
        "model": model,
        "assignments": sort_assignments(assignments, model),
        "unplaced": unplaced,
        "report": build_report(model, assignments),
    }


def reason_for(model, course):
    fitting = [room for room in model["rooms"] if room_fits(course, room)]
    if not fitting:
        return "مفيش قاعة مناسبة للعدد أو النوع"
    return "كل الأوقات المتاحة اتحجزت"


def try_repair(model, assignments, unplaced):
    current = list(assignments)
    remaining = list(unplaced)

    for unit in list(remaining):
        for candidate in list(current):
            moved = attempt_swap(model, current, candidate, unit)
            if moved is not None:
                current = moved
                remaining = [entry for entry in remaining if entry is not unit]
                break
    return current, remaining


def attempt_swap(model, current, candidate, unit):
    def room_free(day, slot, room_id, ignore):
        return not any(
            entry["day"] == day and entry["slot"] == slot and entry["room"]["id"] == room_id and entry is not ignore
            for entry in current
        )

    def teacher_free(day, slot, instructor, ignore):
        return not any(
            entry["day"] == day
            and entry["slot"] == slot
            and entry["course"]["instructor"] == instructor
            and entry is not ignore
            for entry in current
        )

    for day in model["days"]:
        for slot in model["slots"]:
            for room in model["rooms"]:
                if not room_fits(unit["course"], room):
                    continue
                if not room_free(day, slot, room["id"], None):
                    continue
                if not teacher_free(day, slot, unit["course"]["instructor"], None):
                    continue
                if not room_free(candidate["day"], candidate["slot"], candidate["room"]["id"], candidate):
                    continue
                if not teacher_free(candidate["day"], candidate["slot"], candidate["course"]["instructor"], candidate):
                    continue
                if not room_fits(candidate["course"], candidate["room"]):
                    continue
                moved = []
                for entry in current:
                    if entry is candidate:
                        moved.append({**entry, "day": day, "slot": slot, "room": room})
                    else:
                        moved.append(entry)
                moved.append(
                    {
                        "course": unit["course"],
                        "session": unit["index"] + 1,
                        "day": candidate["day"],
                        "slot": candidate["slot"],
                        "room": candidate["room"],
                    }
                )
                return moved
    return None


def sort_assignments(assignments, model):
    return sorted(
        assignments,
        key=lambda entry: (
            model["days"].index(entry["day"]),
            model["slots"].index(entry["slot"]),
            entry["room"]["name"],
        ),
    )


def find_clashes(assignments):
    clashes = []
    rooms = {}
    teachers = {}
    for entry in assignments:
        room_key = (entry["day"], entry["slot"], entry["room"]["id"])
        teacher_key = (entry["day"], entry["slot"], entry["course"]["instructor"])
        if room_key in rooms:
            clashes.append({"kind": "room", "day": entry["day"], "slot": entry["slot"], "first": rooms[room_key], "second": entry})
        else:
            rooms[room_key] = entry
        if teacher_key in teachers:
            clashes.append({"kind": "teacher", "day": entry["day"], "slot": entry["slot"], "first": teachers[teacher_key], "second": entry})
        else:
            teachers[teacher_key] = entry
    return clashes


def build_report(model, assignments):
    total_slots = len(model["days"]) * len(model["slots"])
    rooms = []
    for room in model["rooms"]:
        sessions = [entry for entry in assignments if entry["room"]["id"] == room["id"]]
        used = len({(entry["day"], entry["slot"]) for entry in sessions})
        rooms.append(
            {
                "room": room,
                "sessions": len(sessions),
                "used_slots": used,
                "free_slots": total_slots - used,
                "usage": round(used / total_slots, 3) if total_slots else 0.0,
                "empty": not sessions,
            }
        )
    teachers = []
    for instructor in sorted({course["instructor"] for course in model["courses"]}):
        sessions = [entry for entry in assignments if entry["course"]["instructor"] == instructor]
        slots = len({(entry["day"], entry["slot"]) for entry in sessions})
        teachers.append(
            {
                "instructor": instructor,
                "sessions": len(sessions),
                "slots": slots,
                "load": round(slots / total_slots, 3) if total_slots else 0.0,
            }
        )
    teachers.sort(key=lambda entry: entry["load"], reverse=True)
    rooms.sort(key=lambda entry: entry["usage"])
    overall = (
        round(sum(entry["used_slots"] for entry in rooms) / (total_slots * len(rooms)), 3)
        if total_slots and rooms
        else 0.0
    )
    return {
        "total_slots": total_slots,
        "sessions": len(assignments),
        "clashes": find_clashes(assignments),
        "rooms": rooms,
        "unused_rooms": [entry["room"] for entry in rooms if entry["empty"]],
        "idle_rooms": [entry["room"] for entry in rooms if not entry["empty"] and entry["usage"] < 0.35],
        "teachers": teachers,
        "room_usage": overall,
    }


def to_csv(assignments):
    header = ["اليوم", "الوقت", "القاعة", "المادة", "المدرس", "الطلبة", "النوع"]
    rows = [header]
    for entry in assignments:
        rows.append(
            [
                entry["day"],
                entry["slot"],
                entry["room"]["name"],
                entry["course"]["name"],
                entry["course"]["instructor"],
                str(entry["course"]["students"]),
                "معمل" if entry["course"]["kind"] == "lab" else "محاضرة",
            ]
        )
    return "\n".join(
        ",".join('"%s"' % cell.replace('"', '""') if "," in cell else cell for cell in row) for row in rows
    )
