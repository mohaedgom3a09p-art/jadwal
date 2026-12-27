# jadwal

جدول — وزّع محاضرات الأسبوع على القاعات من غير تعارضات، وشوف القاعات اللي قاعدة فاضية.

A weekly timetable generator for a university department. Give it the rooms, the courses, the teachers and the time slots, and it places every session without a room clash or a teacher in two places at once, then tells you which rooms ended up unused.

![A generated week](screenshots/grid-wide.png)

**Live:** https://mohaedgom3a09p-art.github.io/jadwal/

## The problem

A department builds its weekly timetable in a spreadsheet. Two courses land in the same lab at 10:00, a teacher is booked in two halls at once, a course of 55 students is put in a 30-seat room, and nobody notices until the first week of term when students are standing in the corridor. Meanwhile two rooms sit empty all week because nobody remembered they existed.

The fixing is manual, takes days, and every change breaks something else.

jadwal does it in one pass and shows you the result as a grid you can print.

## What it guarantees

Hard constraints, checked after generation and reported if any survive (they do not, in every test):

| Constraint | Meaning |
| --- | --- |
| One session per room per slot | a room is never double-booked |
| One session per teacher per slot | a teacher is never in two places at once |
| Capacity | the room holds at least as many students as the course has |
| Room kind | a lab course goes to a lab; a lecture never takes a lab away from a lab course |

Soft preferences, applied in this order while placing:

1. A course does not take a second session on the same day until it has one on every other day.
2. Days are balanced: the session goes to the day with the fewest sessions so far, so the week does not pile up on Saturday.
3. Time slots are balanced the same way, so a day's sessions do not all land at 08:30.
4. Among equally good rooms, the one that fits most tightly is used, leaving the big halls free.

## When something does not fit

The generator places the hardest courses first: the ones with the fewest fitting rooms, then the ones with the most students. If a session still has nowhere to go, a repair pass tries to move an already-placed session to another slot so the unplaced one can take its room, and only reports failure after that fails too.

A failure is specific. It says which course, which session number, and whether the cause was no room of the right size and kind, or every slot already taken.

![The room report](screenshots/report.png)

## The report

- **Every room**, with sessions, used slots, and a usage percentage of the week.
- **Unused rooms**: rooms with no session at all. These are the ones to close, or to give to another department.
- **Rooms under 35%**: used, but barely, which is usually a sign the timetable could be compressed into fewer rooms.
- **Teacher load**: sessions and the share of the week each teacher carries, so an overloaded teacher is visible before the term starts.
- **Overall room usage**, one number for the whole plan.

## Input

The page has a form. The CLI takes the same thing as JSON:

```json
{
  "days": ["السبت", "الأحد"],
  "slots": ["08:30", "10:00"],
  "rooms": [{ "id": "r1", "name": "قاعة 101", "capacity": 60, "kind": "lecture" }],
  "courses": [
    { "id": "c1", "name": "شبكات الحاسب", "instructor": "د. أحمد سليم", "students": 55, "sessions": 2, "kind": "lecture" }
  ]
}
```

`kind` is `lecture` or `lab`. `sessions` is how many times the course meets per week. Everything else has a default, so a minimal file is a list of rooms and a list of courses.

```bash
python3 -m server.cli demo/department.json
python3 -m server.cli demo/department.json --csv out.csv --json result.json
```

```
12 sessions placed, 0 unplaced, 0 clashes

السبت
  08:30  شبكات الحاسب             قاعة 101         د. أحمد سليم
  10:00  هياكل البيانات           قاعة 102         د. منى فتحي
```

The CLI exits with status 1 when anything is left unplaced, so a marking script or a CI job can tell.

## Backend

| Endpoint | Method | Body | Returns |
| --- | --- | --- | --- |
| `/health` | GET | none | `{"ok": true, "version": "1.0.0"}` |
| `/generate` | POST | the same JSON the CLI takes | `assignments`, `unplaced`, `report` |

```bash
python3 -m server.app
curl -s localhost:8200/generate -H 'content-type: application/json' -d @demo/department.json | jq '.report.room_usage'
```

### What hosting it needs

- **The page:** nothing. Static files on GitHub Pages, no build step, no keys, no server.
- **The CLI:** Python 3.9 or newer, standard library only.
- **The HTTP API:** Python 3.9+, `pip install -r server/requirements.txt` (Flask), `python3 -m server.app`. It listens on `127.0.0.1:8200`, reads `HOST` and `PORT` from the environment, keeps no state and needs no database. Any host that runs one Python process works: Render, Railway, Fly.io, a VPS. The page does not need it.

## Tests

```bash
node --test tests/*.test.mjs                  # 23 tests
python3 -m unittest discover -s server/tests  # 27 tests
```

Both suites assert the same properties: nothing is double-booked, capacity and room kind are respected, a course spreads across days, sessions spread across the day's slots, generation is deterministic, and an impossible request reports exactly which sessions are left over and why.

## Known limits

- **This is a greedy solver with a repair pass, not an optimal one.** It will place every session in any realistic department, but it does not prove that the plan it found is the best one, and a badly over-subscribed department can still end up with unplaced sessions where a solver that rearranged everything might have found room.
- **No student-group constraints.** If two courses share the same cohort, the tool does not know, so it can put both at 08:30 on the same day. That is the first thing a real department would ask for, and it is the next feature.
- **Sessions are one slot each.** A 3-hour lab that needs two consecutive slots is not modelled.
- **No teacher availability.** A teacher who cannot come on Sunday has to be handled by removing Sunday from `days` for the whole department.
- **No preferences or weights.** Room tightness and day balance are fixed rules, not tunable costs.
- **The grid scrolls sideways on a phone** when there are more than three rooms. The CSV export and the print view are the answer for a phone; the grid itself is built for a screen.

## Licence

MIT. See [LICENSE](LICENSE).
