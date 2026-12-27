import test from "node:test";
import assert from "node:assert/strict";

import { buildReport, findClashes, generate, normalizeInput, roomFits, toCsv } from "../solver.js";

const BASE = {
  days: ["السبت", "الأحد", "الاثنين"],
  slots: ["08:30", "10:00", "11:30"],
  rooms: [
    { id: "r1", name: "قاعة 101", capacity: 60, kind: "lecture" },
    { id: "r2", name: "قاعة 102", capacity: 40, kind: "lecture" },
    { id: "r3", name: "معمل 1", capacity: 30, kind: "lab" },
  ],
  courses: [
    { id: "c1", name: "شبكات", instructor: "د. أحمد", students: 50, sessions: 2, kind: "lecture" },
    { id: "c2", name: "برمجة", instructor: "د. منى", students: 25, sessions: 1, kind: "lab" },
    { id: "c3", name: "رياضة", instructor: "د. سامي", students: 35, sessions: 1, kind: "lecture" },
  ],
};

test("normalizeInput fills defaults", () => {
  const model = normalizeInput({ courses: [{ name: "x" }], rooms: [{ name: "y" }] });
  assert.equal(model.days.length, 5);
  assert.equal(model.slots.length, 5);
  assert.equal(model.rooms[0].capacity, 30);
  assert.equal(model.courses[0].sessions, 1);
});

test("roomFits respects capacity", () => {
  const course = { students: 45, kind: "lecture" };
  assert.equal(roomFits(course, { capacity: 40, kind: "lecture" }), false);
  assert.equal(roomFits(course, { capacity: 60, kind: "lecture" }), true);
});

test("roomFits keeps lab courses out of lecture halls", () => {
  const course = { students: 20, kind: "lab" };
  assert.equal(roomFits(course, { capacity: 200, kind: "lecture" }), false);
  assert.equal(roomFits(course, { capacity: 30, kind: "lab" }), true);
});

test("every session is placed when there is room", () => {
  const result = generate(BASE);
  assert.equal(result.unplaced.length, 0);
  assert.equal(result.assignments.length, 4);
});

test("no room holds two sessions at once", () => {
  const result = generate(BASE);
  assert.deepEqual(findClashes(result.assignments).filter((clash) => clash.kind === "room"), []);
});

test("no teacher is in two places at once", () => {
  const result = generate(BASE);
  assert.deepEqual(findClashes(result.assignments).filter((clash) => clash.kind === "teacher"), []);
});

test("a lab course lands in a lab", () => {
  const result = generate(BASE);
  const lab = result.assignments.find((entry) => entry.course.id === "c2");
  assert.equal(lab.room.kind, "lab");
});

test("a large course lands in a room big enough", () => {
  const result = generate(BASE);
  for (const entry of result.assignments) {
    assert.ok(entry.room.capacity >= entry.course.students, `${entry.course.name} does not fit ${entry.room.name}`);
  }
});

test("the same course is spread over days before doubling up", () => {
  const result = generate(BASE);
  const networks = result.assignments.filter((entry) => entry.course.id === "c1");
  assert.equal(networks.length, 2);
  assert.notEqual(networks[0].day, networks[1].day);
});

test("generation is deterministic", () => {
  const first = generate(BASE).assignments.map((entry) => `${entry.day}/${entry.slot}/${entry.room.id}`);
  const second = generate(BASE).assignments.map((entry) => `${entry.day}/${entry.slot}/${entry.room.id}`);
  assert.deepEqual(first, second);
});

test("an impossible request reports what is left over", () => {
  const impossible = {
    days: ["السبت"],
    slots: ["08:30"],
    rooms: [{ id: "r1", name: "قاعة", capacity: 10, kind: "lecture" }],
    courses: [{ id: "c1", name: "شبكات", instructor: "د. أحمد", students: 50, sessions: 1, kind: "lecture" }],
  };
  const result = generate(impossible);
  assert.equal(result.assignments.length, 0);
  assert.equal(result.unplaced.length, 1);
  assert.match(result.unplaced[0].reason, /قاعة/);
});

test("too many sessions for the slots leaves some unplaced", () => {
  const crowded = {
    days: ["السبت"],
    slots: ["08:30"],
    rooms: [{ id: "r1", name: "قاعة", capacity: 60, kind: "lecture" }],
    courses: [
      { id: "c1", name: "أ", instructor: "د. أحمد", students: 20, sessions: 2, kind: "lecture" },
      { id: "c2", name: "ب", instructor: "د. منى", students: 20, sessions: 1, kind: "lecture" },
    ],
  };
  const result = generate(crowded);
  assert.equal(result.assignments.length, 1);
  assert.equal(result.unplaced.length, 2);
});

test("the report names rooms nobody uses", () => {
  const result = generate({
    days: ["السبت"],
    slots: ["08:30"],
    rooms: [
      { id: "r1", name: "قاعة 101", capacity: 60, kind: "lecture" },
      { id: "r2", name: "قاعة 102", capacity: 60, kind: "lecture" },
    ],
    courses: [{ id: "c1", name: "شبكات", instructor: "د. أحمد", students: 20, sessions: 1, kind: "lecture" }],
  });
  assert.equal(result.report.unusedRooms.length, 1);
  assert.equal(result.report.sessions, 1);
});

test("room usage counts slots, not sessions", () => {
  const result = generate(BASE);
  const room = result.report.rooms.find((entry) => entry.room.id === "r1");
  assert.ok(room.usedSlots >= 1);
  assert.ok(room.usage > 0 && room.usage <= 1);
});

test("overall room usage is between zero and one", () => {
  const usage = generate(BASE).report.roomUsage;
  assert.ok(usage > 0 && usage <= 1);
});

test("teacher load is reported per teacher", () => {
  const report = generate(BASE).report;
  const teacher = report.teachers.find((entry) => entry.instructor === "د. أحمد");
  assert.equal(teacher.sessions, 2);
});

test("a clash in hand-written data is detected", () => {
  const model = normalizeInput(BASE);
  const course = model.courses[0];
  const room = model.rooms[0];
  const clashes = findClashes([
    { course, session: 1, day: "السبت", slot: "08:30", room },
    { course, session: 2, day: "السبت", slot: "08:30", room },
  ]);
  assert.equal(clashes.length, 2);
});

test("csv has a header and one row per session", () => {
  const result = generate(BASE);
  const csv = toCsv(result.assignments, result.model).split("\n");
  assert.equal(csv.length, result.assignments.length + 1);
  assert.match(csv[0], /اليوم/);
});

test("csv quotes cells with commas", () => {
  const model = normalizeInput({ courses: [{ name: "شبكات, متقدمة", instructor: "د. أحمد" }], rooms: [{ name: "قاعة" }] });
  const csv = toCsv([{ course: model.courses[0], session: 1, day: "السبت", slot: "08:30", room: model.rooms[0] }], model);
  assert.match(csv, /"شبكات, متقدمة"/);
});

test("an empty schedule produces an empty report", () => {
  const report = buildReport(normalizeInput({ courses: [], rooms: [] }), []);
  assert.equal(report.sessions, 0);
  assert.equal(report.clashes.length, 0);
});

test("sessions spread across the week instead of piling on the first day", () => {
  const spread = {
    days: ["السبت", "الأحد", "الاثنين", "الثلاثاء"],
    slots: ["08:30", "10:00"],
    rooms: [{ id: "r1", name: "قاعة", capacity: 60, kind: "lecture" }],
    courses: [
      { id: "c1", name: "أ", instructor: "د. أحمد", students: 20, sessions: 1, kind: "lecture" },
      { id: "c2", name: "ب", instructor: "د. منى", students: 20, sessions: 1, kind: "lecture" },
      { id: "c3", name: "ج", instructor: "د. سامي", students: 20, sessions: 1, kind: "lecture" },
      { id: "c4", name: "د", instructor: "د. هدى", students: 20, sessions: 1, kind: "lecture" },
    ],
  };
  const result = generate(spread);
  const days = result.assignments.map((entry) => entry.day);
  assert.equal(new Set(days).size, 4);
});

test("no day gets more sessions than another until every day has one", () => {
  const spread = {
    days: ["السبت", "الأحد", "الاثنين"],
    slots: ["08:30", "10:00", "11:30"],
    rooms: [{ id: "r1", name: "قاعة", capacity: 60, kind: "lecture" }],
    courses: [1, 2, 3, 4, 5, 6].map((index) => ({
      id: `c${index}`,
      name: `مادة ${index}`,
      instructor: `د. ${index}`,
      students: 20,
      sessions: 1,
      kind: "lecture",
    })),
  };
  const result = generate(spread);
  const counts = {};
  for (const entry of result.assignments) counts[entry.day] = (counts[entry.day] || 0) + 1;
  assert.equal(counts["السبت"], 2);
  assert.equal(counts["الأحد"], 2);
  assert.equal(counts["الاثنين"], 2);
});

test("a day's sessions use different time slots", () => {
  const oneDay = {
    days: ["السبت"],
    slots: ["08:30", "10:00", "11:30", "13:00"],
    rooms: [{ id: "r1", name: "قاعة", capacity: 60, kind: "lecture" }],
    courses: [1, 2, 3, 4].map((index) => ({
      id: `c${index}`,
      name: `مادة ${index}`,
      instructor: `د. ${index}`,
      students: 20,
      sessions: 1,
      kind: "lecture",
    })),
  };
  const result = generate(oneDay);
  const slots = result.assignments.map((entry) => entry.slot);
  assert.equal(new Set(slots).size, 4);
});
