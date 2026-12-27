import { generate, toCsv } from "./solver.js";
import { SAMPLE } from "./samples.js";

const state = {
  rooms: [],
  courses: [],
  result: null,
};

const byId = (id) => document.getElementById(id);
let toastTimer = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function toast(message) {
  const node = byId("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 2400);
}

function setStatus(text, mode) {
  const node = byId("status");
  node.textContent = text;
  node.className = `status ${mode || ""}`;
}

function splitList(value) {
  return String(value || "")
    .split(/[،,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function renderRooms() {
  byId("rooms").innerHTML = state.rooms
    .map(
      (room, index) => `
      <div class="row" data-index="${index}">
        <input class="name" value="${escapeHtml(room.name)}" placeholder="اسم القاعة" data-field="name">
        <input class="num" type="number" min="1" value="${room.capacity}" data-field="capacity" aria-label="عدد الكراسي">
        <select data-field="kind">
          <option value="lecture"${room.kind === "lecture" ? " selected" : ""}>محاضرة</option>
          <option value="lab"${room.kind === "lab" ? " selected" : ""}>معمل</option>
        </select>
        <button class="remove" data-remove="room" aria-label="احذف">×</button>
      </div>`
    )
    .join("");
}

function renderCourses() {
  byId("courses").innerHTML = state.courses
    .map(
      (course, index) => `
      <div class="row course" data-index="${index}">
        <input class="name" value="${escapeHtml(course.name)}" placeholder="اسم المادة" data-field="name">
        <input class="teacher" value="${escapeHtml(course.instructor)}" placeholder="المدرس" data-field="instructor">
        <input class="num" type="number" min="1" value="${course.students}" data-field="students" aria-label="عدد الطلبة">
        <input class="num" type="number" min="1" max="5" value="${course.sessions}" data-field="sessions" aria-label="عدد المحاضرات">
        <select data-field="kind">
          <option value="lecture"${course.kind === "lecture" ? " selected" : ""}>محاضرة</option>
          <option value="lab"${course.kind === "lab" ? " selected" : ""}>معمل</option>
        </select>
        <button class="remove" data-remove="course" aria-label="احذف">×</button>
      </div>`
    )
    .join("");
}

function bindRows() {
  for (const container of [byId("rooms"), byId("courses")]) {
    container.addEventListener("input", (event) => {
      const row = event.target.closest(".row");
      if (!row) return;
      const index = Number(row.dataset.index);
      const field = event.target.dataset.field;
      if (!field) return;
      const list = container.id === "rooms" ? state.rooms : state.courses;
      const numeric = field === "capacity" || field === "students" || field === "sessions";
      list[index][field] = numeric ? Number(event.target.value) || 1 : event.target.value;
    });
    container.addEventListener("change", (event) => {
      const row = event.target.closest(".row");
      if (!row || event.target.dataset.field !== "kind") return;
      const list = container.id === "rooms" ? state.rooms : state.courses;
      list[Number(row.dataset.index)].kind = event.target.value;
    });
    container.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove]");
      if (!button) return;
      const row = button.closest(".row");
      const index = Number(row.dataset.index);
      if (button.dataset.remove === "room") state.rooms.splice(index, 1);
      else state.courses.splice(index, 1);
      renderRooms();
      renderCourses();
    });
  }
}

function colorFor(kind) {
  return kind === "lab" ? "#c4b5fd" : "#a5b4fc";
}

function renderResult() {
  const { model, assignments, unplaced, report } = state.result;
  byId("results").hidden = false;
  byId("stamp").textContent = `${model.days.length} أيام × ${model.slots.length} مواعيد`;

  const clashCount = report.clashes.length;
  byId("chips").innerHTML = `
    <div class="chip ${unplaced.length ? "warn" : "good"}"><b>${assignments.length}</b><span>محاضرة اتظبطت</span></div>
    <div class="chip ${unplaced.length ? "bad" : "good"}"><b>${unplaced.length}</b><span>ما لقيتش لها مكان</span></div>
    <div class="chip ${clashCount ? "bad" : "good"}"><b>${clashCount}</b><span>تعارض</span></div>
    <div class="chip"><b>${Math.round(report.roomUsage * 100)}%</b><span>استخدام القاعات</span></div>`;

  const byCell = new Map();
  for (const entry of assignments) {
    byCell.set(`${entry.day}\u0001${entry.slot}\u0001${entry.room.id}`, entry);
  }
  const head = `<thead><tr><th class="corner">الوقت</th>${model.rooms
    .map((room) => `<th>${escapeHtml(room.name)}<small>${room.kind === "lab" ? "معمل" : "محاضرة"} · ${room.capacity}</small></th>`)
    .join("")}</tr></thead>`;
  const body = model.days
    .map(
      (day) =>
        `<tr><th class="day" colspan="${model.rooms.length + 1}">${escapeHtml(day)}</th></tr>` +
        model.slots
          .map(
            (slot) =>
              `<tr><th class="slot">${escapeHtml(slot)}</th>` +
              model.rooms
                .map((room) => {
                  const entry = byCell.get(`${day}\u0001${slot}\u0001${room.id}`);
                  if (!entry) return `<td class="empty"></td>`;
                  return `<td class="filled" style="--tint:${colorFor(entry.course.kind)}"><b>${escapeHtml(entry.course.name)}</b><small>${escapeHtml(entry.course.instructor)} · ${entry.course.students}</small></td>`;
                })
                .join("") +
              "</tr>"
          )
          .join("")
    )
    .join("");
  byId("grid").innerHTML = head + `<tbody>${body}</tbody>`;

  byId("roomReport").innerHTML = report.rooms
    .map(
      (entry) => `
      <div class="meter ${entry.emptyRooms ? "zero" : ""}">
        <div class="meter-head">
          <span>${escapeHtml(entry.room.name)}</span>
          <span class="meta">${entry.sessions} محاضرة · ${Math.round(entry.usage * 100)}%</span>
        </div>
        <div class="track"><span style="width:${Math.max(2, Math.round(entry.usage * 100))}%"></span></div>
      </div>`
    )
    .join("");

  byId("teacherReport").innerHTML = report.teachers
    .map(
      (entry) => `
      <div class="meter">
        <div class="meter-head">
          <span>${escapeHtml(entry.instructor)}</span>
          <span class="meta">${entry.sessions} محاضرة · ${Math.round(entry.load * 100)}% من الأسبوع</span>
        </div>
        <div class="track"><span style="width:${Math.max(2, Math.round(entry.load * 100))}%"></span></div>
      </div>`
    )
    .join("");

  const problems = [];
  if (unplaced.length) {
    for (const entry of unplaced) {
      problems.push(`<div class="problem bad">${escapeHtml(entry.course.name)}: محاضرة ${entry.index + 1} ما لقيتش لها مكان. ${escapeHtml(entry.reason)}</div>`);
    }
  }
  if (report.unusedRooms.length) {
    problems.push(`<div class="problem warn">قاعات ما اتستخدمتش خالص: ${report.unusedRooms.map((room) => escapeHtml(room.name)).join("، ")}</div>`);
  }
  if (report.idleRooms.length) {
    problems.push(`<div class="problem warn">قاعات استخدامها أقل من 35%: ${report.idleRooms.map((room) => escapeHtml(room.name)).join("، ")}</div>`);
  }
  if (!problems.length) problems.push(`<div class="problem good">مفيش تعارضات، وكل القاعات مستخدمة.</div>`);
  byId("problems").innerHTML = problems.join("");
  byId("problemCount").textContent = `${problems.length} ملاحظة`;
  byId("results").scrollIntoView({ behavior: "smooth", block: "start" });
}

function run() {
  const days = splitList(byId("days").value);
  const slots = splitList(byId("slots").value);
  if (days.length === 0 || slots.length === 0) {
    toast("اكتب أيام الأسبوع والمواعيد");
    return;
  }
  if (state.rooms.length === 0 || state.courses.length === 0) {
    toast("ضيف قاعة ومادة على الأقل");
    return;
  }
  state.result = generate({ days, slots, rooms: state.rooms, courses: state.courses });
  setStatus("الجدول جاهز", "done");
  renderResult();
}

function loadSample() {
  state.rooms = SAMPLE.rooms.map((room) => ({ ...room }));
  state.courses = SAMPLE.courses.map((course) => ({ ...course }));
  byId("days").value = SAMPLE.days.join("، ");
  byId("slots").value = SAMPLE.slots.join("، ");
  renderRooms();
  renderCourses();
  byId("results").hidden = true;
  setStatus("مثال جاهز", "done");
}

function reset() {
  state.rooms = [{ name: "قاعة 101", capacity: 50, kind: "lecture" }];
  state.courses = [{ name: "", instructor: "", students: 30, sessions: 1, kind: "lecture" }];
  renderRooms();
  renderCourses();
  byId("results").hidden = true;
  setStatus("جاهز", "");
}

function download() {
  if (!state.result) return;
  const csv = toCsv(state.result.assignments, state.result.model);
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "jadwal.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function wire() {
  bindRows();
  byId("addRoom").addEventListener("click", () => {
    state.rooms.push({ name: `قاعة ${state.rooms.length + 101}`, capacity: 40, kind: "lecture" });
    renderRooms();
  });
  byId("addCourse").addEventListener("click", () => {
    state.courses.push({ name: "", instructor: "", students: 30, sessions: 1, kind: "lecture" });
    renderCourses();
  });
  byId("sample").addEventListener("click", loadSample);
  byId("reset").addEventListener("click", reset);
  byId("run").addEventListener("click", run);
  byId("csv").addEventListener("click", download);
  byId("print").addEventListener("click", () => window.print());
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("./sw.js", { scope: "./" });
  } catch (error) {
    toast("بيشتغل عادي، بس مش هيتحفظ للاستخدام أوفلاين");
  }
}

function boot() {
  wire();
  loadSample();
  registerServiceWorker();
}

boot();
