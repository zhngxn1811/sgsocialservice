(function (root) {
  "use strict";

  const isTmsUrl = url => /^https:\/\/tms\.ssi\.gov\.sg\/[^\s"'<>]*$/.test(String(url || ""));

  async function loadTms() {
    try {
      const response = await fetch("/api/training/tms-courses", { headers: { Accept: "application/json" } });
      if (!response.ok) return [];
      const { courses } = await response.json();
      return Array.isArray(courses) ? courses.filter(course => course && isTmsUrl(course.url) && course.title) : [];
    } catch {
      return [];
    }
  }

  root.SGSSTmsCourses = { isTmsUrl, loadTms };
  if (typeof document === "undefined") return;

  const count = document.getElementById("trainingCount");
  if (!count) return;
  const curated = Number(count.dataset.curatedCount);
  if (!Number.isInteger(curated)) return;
  loadTms().then(courses => {
    count.textContent = new Intl.NumberFormat("en-SG").format(curated + courses.length);
  });
})(typeof window !== "undefined" ? window : globalThis);
