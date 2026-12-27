export function normalizeInput(input) {
  const days = input.days && input.days.length ? input.days.map(String) : ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
  const slots = input.slots && input.slots.length ? input.slots.map(String) : ["08:30", "10:00", "11:30", "13:00", "14:30"];
  const rooms = (input.rooms || []).map((room, index) => ({
    id: String(room.id ?? `room-${index + 1}`),
    name: String(room.name ?? `قاعة ${index + 1}`),
    capacity: Number(room.capacity ?? 30),
    kind: room.kind === "lab" ? "lab" : "lecture",
  }));
  const courses = (input.courses || []).map((course, index) => ({
    id: String(course.id ?? `course-${index + 1}`),
    name: String(course.name ?? `مادة ${index + 1}`),
    instructor: String(course.instructor ?? "غير محدد"),
    students: Number(course.students ?? 30),
    sessions: Math.max(1, Number(course.sessions ?? 1)),
    kind: course.kind === "lab" ? "lab" : "lecture",
    maxPerDay: Math.max(1, Number(course.maxPerDay ?? 1)),
  }));
  return { days, slots, rooms, courses };
}

export function roomFits(course, room) {
  if (course.kind === "lab" && room.kind !== "lab") return false;
  if (course.kind === "lecture" && room.kind === "lab") return room.capacity >= course.students;
  return room.capacity >= course.students;
}

function key(day, slot, id) {
  return `${day}\u0001${slot}\u0001${id}`;
}

export function buildUnits(courses) {
  const units = [];
  for (const course of courses) {
    for (let index = 0; index < course.sessions; index += 1) {
      units.push({ course, index });
    }
  }
  return units;
}

function feasibility(input, course) {
  let count = 0;
  for (const day of input.days) {
    for (const slot of input.slots) {
      for (const room of input.rooms) {
        if (roomFits(course, room)) count += 1;
      }
    }
  }
  return count;
}

export function generate(input, options = {}) {
  const model = normalizeInput(input);
  const usedRoom = new Set();
  const usedTeacher = new Set();
  const perDay = new Map();
  const dayTotals = new Map();
  const slotTotals = new Map();
  const assignments = [];
  const unplaced = [];

  const units = buildUnits(model.courses).sort((left, right) => {
    const leftFit = feasibility(model, left.course);
    const rightFit = feasibility(model, right.course);
    if (leftFit !== rightFit) return leftFit - rightFit;
    if (left.course.students !== right.course.students) return right.course.students - left.course.students;
    return left.course.name.localeCompare(right.course.name, "ar");
  });

  const dayCount = (courseId, day) => perDay.get(key(day, "", courseId)) || 0;

  const candidates = (course) => {
    const options = [];
    for (const day of model.days) {
      for (const slot of model.slots) {
        for (const room of model.rooms) {
          if (!roomFits(course, room)) continue;
          if (usedRoom.has(key(day, slot, room.id))) continue;
          if (usedTeacher.has(key(day, slot, course.instructor))) continue;
          const load = dayCount(course.id, day);
          const tight = load >= course.maxPerDay ? 1 : 0;
          options.push({
            day,
            slot,
            room,
            tight,
            load,
            dayLoad: dayTotals.get(day) || 0,
            slotLoad: slotTotals.get(slot) || 0,
          });
        }
      }
    }
    return options.sort((left, right) => {
      if (left.tight !== right.tight) return left.tight - right.tight;
      if (left.load !== right.load) return left.load - right.load;
      if (left.dayLoad !== right.dayLoad) return left.dayLoad - right.dayLoad;
      if (left.slotLoad !== right.slotLoad) return left.slotLoad - right.slotLoad;
      const leftRoom = left.room.capacity - course.students;
      const rightRoom = right.room.capacity - course.students;
      if (leftRoom !== rightRoom) return leftRoom - rightRoom;
      if (left.day !== right.day) return model.days.indexOf(left.day) - model.days.indexOf(right.day);
      return model.slots.indexOf(left.slot) - model.slots.indexOf(right.slot);
    });
  };

  for (const unit of units) {
    const options = candidates(unit.course);
    if (options.length === 0) {
      unplaced.push({ course: unit.course, index: unit.index, reason: reasonFor(model, unit.course) });
      continue;
    }
    const chosen = options[0];
    usedRoom.add(key(chosen.day, chosen.slot, chosen.room.id));
    usedTeacher.add(key(chosen.day, chosen.slot, unit.course.instructor));
    const dayKey = key(chosen.day, "", unit.course.id);
    perDay.set(dayKey, (perDay.get(dayKey) || 0) + 1);
    dayTotals.set(chosen.day, (dayTotals.get(chosen.day) || 0) + 1);
    slotTotals.set(chosen.slot, (slotTotals.get(chosen.slot) || 0) + 1);
    assignments.push({
      course: unit.course,
      session: unit.index + 1,
      day: chosen.day,
      slot: chosen.slot,
      room: chosen.room,
    });
  }

  const repaired = options.repair === false ? { assignments, unplaced } : repair(model, assignments, unplaced);

  return {
    model,
    assignments: sortAssignments(repaired.assignments, model),
    unplaced: repaired.unplaced,
    report: buildReport(model, repaired.assignments),
  };
}

function reasonFor(model, course) {
  const fitting = model.rooms.filter((room) => roomFits(course, room));
  if (fitting.length === 0) return "مفيش قاعة مناسبة للعدد أو النوع";
  return "كل الأوقات المتاحة اتحجزت";
}

function repair(model, assignments, unplaced) {
  let remaining = [...unplaced];
  let current = [...assignments];
  if (remaining.length === 0) return { assignments: current, unplaced: remaining };

  for (const unit of [...remaining]) {
    for (const candidate of current) {
      const swap = trySwap(model, current, candidate, unit);
      if (swap) {
        current = swap;
        remaining = remaining.filter((entry) => entry !== unit);
        break;
      }
    }
  }
  return { assignments: current, unplaced: remaining };
}

function trySwap(model, current, candidate, unit) {
  const roomFree = (day, slot, roomId, ignoreCourseId) =>
    !current.some(
      (entry) =>
        entry.day === day &&
        entry.slot === slot &&
        entry.room.id === roomId &&
        entry.course.id !== ignoreCourseId
    );
  const teacherFree = (day, slot, instructor, ignoreCourseId) =>
    !current.some(
      (entry) =>
        entry.day === day &&
        entry.slot === slot &&
        entry.course.instructor === instructor &&
        entry.course.id !== ignoreCourseId
    );

  for (const day of model.days) {
    for (const slot of model.slots) {
      for (const room of model.rooms) {
        if (!roomFits(unit.course, room)) continue;
        if (!roomFree(day, slot, room.id, null)) continue;
        if (!teacherFree(day, slot, unit.course.instructor, null)) continue;
        const movedRoom = roomFree(candidate.day, candidate.slot, candidate.room.id, candidate.course.id);
        const movedTeacher = teacherFree(candidate.day, candidate.slot, candidate.course.instructor, candidate.course.id);
        const movedFits = roomFits(candidate.course, candidate.room);
        if (!movedRoom || !movedTeacher || !movedFits) continue;
        const next = current.map((entry) =>
          entry === candidate ? { ...entry, day, slot, room } : entry
        );
        next.push({ course: unit.course, session: unit.index + 1, day: candidate.day, slot: candidate.slot, room: candidate.room });
        return next;
      }
    }
  }
  return null;
}

function sortAssignments(assignments, model) {
  return [...assignments].sort((left, right) => {
    const dayDiff = model.days.indexOf(left.day) - model.days.indexOf(right.day);
    if (dayDiff !== 0) return dayDiff;
    const slotDiff = model.slots.indexOf(left.slot) - model.slots.indexOf(right.slot);
    if (slotDiff !== 0) return slotDiff;
    return left.room.name.localeCompare(right.room.name, "ar");
  });
}

export function buildReport(model, assignments) {
  const totalSlots = model.days.length * model.slots.length;
  const rooms = model.rooms.map((room) => {
    const sessions = assignments.filter((entry) => entry.room.id === room.id);
    const usedSlots = new Set(sessions.map((entry) => `${entry.day}\u0001${entry.slot}`)).size;
    const seatsUsed = sessions.reduce((sum, entry) => sum + entry.course.students, 0);
    return {
      room,
      sessions: sessions.length,
      usedSlots,
      freeSlots: totalSlots - usedSlots,
      usage: totalSlots ? Number((usedSlots / totalSlots).toFixed(3)) : 0,
      seatsUsed,
      emptyRooms: sessions.length === 0,
    };
  });
  const teachers = [...new Set(model.courses.map((course) => course.instructor))].map((instructor) => {
    const sessions = assignments.filter((entry) => entry.course.instructor === instructor);
    const load = new Set(sessions.map((entry) => `${entry.day}\u0001${entry.slot}`)).size;
    return { instructor, sessions: sessions.length, slots: load, load: totalSlots ? Number((load / totalSlots).toFixed(3)) : 0 };
  });
  const clashes = findClashes(assignments);
  return {
    totalSlots,
    sessions: assignments.length,
    unplaced: 0,
    clashes,
    rooms: rooms.sort((left, right) => left.usage - right.usage),
    unusedRooms: rooms.filter((entry) => entry.emptyRooms).map((entry) => entry.room),
    idleRooms: rooms.filter((entry) => !entry.emptyRooms && entry.usage < 0.35).map((entry) => entry.room),
    teachers: teachers.sort((left, right) => right.load - left.load),
    roomUsage: totalSlots ? Number((rooms.reduce((sum, entry) => sum + entry.usedSlots, 0) / (totalSlots * rooms.length)).toFixed(3)) : 0,
  };
}

export function findClashes(assignments) {
  const clashes = [];
  const roomSeen = new Map();
  const teacherSeen = new Map();
  for (const entry of assignments) {
    const roomKey = `${entry.day}\u0001${entry.slot}\u0001${entry.room.id}`;
    const teacherKey = `${entry.day}\u0001${entry.slot}\u0001${entry.course.instructor}`;
    if (roomSeen.has(roomKey)) {
      clashes.push({ kind: "room", day: entry.day, slot: entry.slot, first: roomSeen.get(roomKey), second: entry });
    } else {
      roomSeen.set(roomKey, entry);
    }
    if (teacherSeen.has(teacherKey)) {
      clashes.push({ kind: "teacher", day: entry.day, slot: entry.slot, first: teacherSeen.get(teacherKey), second: entry });
    } else {
      teacherSeen.set(teacherKey, entry);
    }
  }
  return clashes;
}

export function toCsv(assignments, model) {
  const header = ["اليوم", "الوقت", "القاعة", "المادة", "المدرس", "الطلبة", "النوع"];
  const rows = assignments.map((entry) => [
    entry.day,
    entry.slot,
    entry.room.name,
    entry.course.name,
    entry.course.instructor,
    String(entry.course.students),
    entry.course.kind === "lab" ? "معمل" : "محاضرة",
  ]);
  return [header, ...rows]
    .map((row) => row.map((cell) => (cell.includes(",") ? `"${cell.replaceAll('"', '""')}"` : cell)).join(","))
    .join("\n");
}
