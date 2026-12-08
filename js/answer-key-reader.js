// Local answer-key reader: finds the empty and blue-filled bubbles of the
// printed key from their circular outlines, and reads the printed question
// numbers with OCR when a page has them. No fixed table layout is assumed and
// unclear rows are reported instead of guessed.
"use strict";
const PDFJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
let pdfPromise;

function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfPromise)
    pdfPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = PDFJS_URL;
      script.onload = () => {
        if (!window.pdfjsLib) reject(new Error("تعذر تحميل قارئ PDF."));
        else {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
          resolve(window.pdfjsLib);
        }
      };
      script.onerror = () => reject(new Error("تعذر تحميل مكتبة قراءة PDF. تحقق من الاتصال بالإنترنت."));
      document.head.appendChild(script);
    });
  return pdfPromise;
}

const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
let tesseractPromise;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tesseractPromise)
    tesseractPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = TESSERACT_URL;
      script.onload = () =>
        window.Tesseract ? resolve(window.Tesseract) : reject(new Error("تعذر تحميل OCR."));
      script.onerror = () => reject(new Error("تعذر تحميل مكتبة OCR. تحقق من الاتصال بالإنترنت."));
      document.head.appendChild(script);
    });
  return tesseractPromise;
}

// OCR reads printed question numbers from the rendered answer-key page.
// Tesseract bounding boxes are aligned with detected bubble rows.
async function attachOcrNumbers(canvas, panels, radius) {
  const tess = await loadTesseract();
  const worker = await tess.createWorker("eng");
  try {
    const result = await worker.recognize(canvas);
    const words = ((result.data && result.data.words) || []).filter((w) => (w.confidence ?? 0) >= 35);
    const tokens = [];
    for (const word of words) {
      const raw = String(word.text || "")
        .trim()
        .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
      const match = raw.match(/^[[(]?(\d{1,4})[)\].,:;\-]?$/);
      if (!match) continue;
      const box = word.bbox || {};
      tokens.push({
        number: Number(match[1]),
        x: (box.x0 + box.x1) / 2,
        y: (box.y0 + box.y1) / 2,
        confidence: word.confidence || 0,
      });
    }
    const claimed = new Set();
    for (const panel of panels)
      for (const row of panel.rows) {
        if (Number.isInteger(row.printedNumber) && row.printedNumber > 0) continue;
        const left = panel.columns[0];
        const candidates = tokens.filter(
          (t) =>
            !claimed.has(t) &&
            t.x < left &&
            left - t.x <= radius * 7.5 &&
            Math.abs(t.y - row.y) <= radius * 1.35,
        );
        candidates.sort(
          (a, b) => Math.abs(a.y - row.y) - Math.abs(b.y - row.y) || b.confidence - a.confidence,
        );
        if (
          candidates.length &&
          (candidates.length === 1 ||
            Math.abs(candidates[0].y - row.y) + radius * 0.08 < Math.abs(candidates[1].y - row.y))
        ) {
          row.printedNumber = candidates[0].number;
          row.numberSource = "ocr";
          claimed.add(candidates[0]);
        }
      }
    return tokens.length;
  } finally {
    await worker.terminate();
  }
}

function isBlue(r, g, b) {
  return b > 125 && g > 75 && b > r * 1.35 && g > r * 1.15 && b - g < 105;
}

function blueComponents(imageData, width, height) {
  const d = imageData.data,
    seen = new Uint8Array(width * height),
    found = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const start = y * width + x,
        pi = start * 4;
      if (seen[start] || !isBlue(d[pi], d[pi + 1], d[pi + 2])) continue;
      const stack = [start];
      seen[start] = 1;
      let minX = x,
        maxX = x,
        minY = y,
        maxY = y,
        count = 0,
        sumX = 0,
        sumY = 0;
      while (stack.length) {
        const p = stack.pop(),
          cx = p % width,
          cy = (p / width) | 0;
        count++;
        sumX += cx;
        sumY += cy;
        minX = Math.min(minX, cx);
        maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy);
        maxY = Math.max(maxY, cy);
        for (let yy = Math.max(0, cy - 1); yy <= Math.min(height - 1, cy + 1); yy++) {
          for (let xx = Math.max(0, cx - 1); xx <= Math.min(width - 1, cx + 1); xx++) {
            const q = yy * width + xx;
            if (!seen[q] && isBlue(d[q * 4], d[q * 4 + 1], d[q * 4 + 2])) {
              seen[q] = 1;
              stack.push(q);
            }
          }
        }
      }
      const bw = maxX - minX + 1,
        bh = maxY - minY + 1;
      if (count > 500 && bw > 22 && bh > 22 && bw / bh > 0.72 && bw / bh < 1.35) {
        found.push({ x: sumX / count, y: sumY / count, area: count });
      }
    }
  return found;
}

function isDarkOutline(r, g, b) {
  // Covers the maroon/black outlines used by common printed answer sheets.
  return (r < 180 && g < 155 && b < 180 && r - g > 5) || (r < 105 && g < 105 && b < 105);
}

function median(values) {
  if (!values.length) return 0;
  const a = [...values].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

function clusterValues(values, tolerance) {
  const groups = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    const last = groups[groups.length - 1];
    if (!last || value - last.values[last.values.length - 1] > tolerance) groups.push({ values: [value] });
    else last.values.push(value);
  }
  return groups.map((g) => g.values.reduce((a, b) => a + b, 0) / g.values.length);
}

function detectCircleCenters(imageData, width, height, marks) {
  const d = imageData.data;
  const radius = Math.max(10, Math.round(width * 0.0185));
  const offsets = [];
  for (let i = 0; i < 32; i++) {
    const angle = (i * Math.PI * 2) / 32;
    offsets.push([Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))]);
  }
  const candidates = [];
  // Search around the marked-answer area, with enough margin to include all four columns
  // even when the selected answers happen to be concentrated in the middle columns.
  const minMarkX = Math.min(...marks.map((m) => m.x)),
    maxMarkX = Math.max(...marks.map((m) => m.x));
  const minMarkY = Math.min(...marks.map((m) => m.y)),
    maxMarkY = Math.max(...marks.map((m) => m.y));
  const xStart = Math.max(radius + 2, Math.floor(minMarkX - radius * 8));
  const xEnd = Math.min(width - radius - 2, Math.ceil(maxMarkX + radius * 8));
  const yStart = Math.max(radius + 2, Math.floor(minMarkY - radius * 3));
  const yEnd = Math.min(height - radius - 2, Math.ceil(maxMarkY + radius * 3));
  for (let y = yStart; y < yEnd; y += 2) {
    for (let x = xStart; x < xEnd; x += 2) {
      let score = 0;
      for (const [dx, dy] of offsets) {
        const p = ((y + dy) * width + x + dx) * 4;
        if (isDarkOutline(d[p], d[p + 1], d[p + 2])) score++;
      }
      if (score >= 17) candidates.push({ x, y, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const centers = [];
  const minDistance2 = Math.pow(radius * 0.55, 2);
  for (const c of candidates) {
    if (centers.every((p) => Math.pow(p.x - c.x, 2) + Math.pow(p.y - c.y, 2) > minDistance2)) centers.push(c);
  }
  return { centers, radius };
}

function bestFourColumns(group, radius) {
  if (group.length < 4) return null;
  let best = null;
  for (let a = 0; a < group.length - 3; a++) {
    for (let b = a + 1; b < group.length - 2; b++) {
      for (let c = b + 1; c < group.length - 1; c++) {
        for (let e = c + 1; e < group.length; e++) {
          const cols = [group[a], group[b], group[c], group[e]];
          const gaps = [cols[1] - cols[0], cols[2] - cols[1], cols[3] - cols[2]];
          const avg = gaps.reduce((s, v) => s + v, 0) / 3;
          if (avg < radius * 1.7 || avg > radius * 3.9) continue;
          const cv = Math.sqrt(gaps.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / 3) / avg;
          if (!best || cv < best.cv) best = { cols, cv };
        }
      }
    }
  }
  return best && best.cv <= 0.22 ? best.cols : null;
}

function detectPanels(circleCenters, radius) {
  const tolerance = radius * 0.68;
  const xs = clusterValues(
    circleCenters.map((p) => p.x),
    tolerance,
  );
  const xGroups = [];
  for (const x of xs) {
    const last = xGroups[xGroups.length - 1];
    if (!last || x - last[last.length - 1] > radius * 4.3) xGroups.push([x]);
    else last.push(x);
  }

  const panels = [];
  for (const xGroup of xGroups) {
    const columns = bestFourColumns(xGroup, radius);
    if (!columns) continue;
    const relevant = circleCenters.filter((p) => columns.some((x) => Math.abs(p.x - x) <= radius * 0.58));
    const ys = clusterValues(
      relevant.map((p) => p.y),
      radius * 0.78,
    );
    if (ys.length < 1) continue;
    // Circle-outline scoring can miss a few unfilled bubbles in low-resolution
    // or anti-aliased PDFs. The answer grid has fixed four-column geometry;
    // when a row has a detected circle position, complete missing centers from
    // that regular grid and sample the actual bubble interior below. This avoids
    // dropping an entire answer panel because one outline scored just below threshold.
    const rows = ys.map((y) => ({
      y,
      circles: columns.map((x) => {
        const matches = relevant.filter(
          (p) => Math.abs(p.x - x) <= radius * 0.58 && Math.abs(p.y - y) <= radius * 0.78,
        );
        return matches.length
          ? matches.sort((a, b) => b.score - a.score)[0]
          : { x, y, score: 0, inferred: true };
      }),
    }));

    const gaps = rows.slice(1).map((r, i) => r.y - rows[i].y);
    const normalStep = median(gaps.filter((g) => g <= median(gaps) * 1.8));
    const splitGap = normalStep ? normalStep * 1.55 : radius * 3.2;
    let band = [];
    for (const row of rows) {
      if (band.length && row.y - band[band.length - 1].y > splitGap) {
        panels.push({ x: columns.reduce((a, b) => a + b, 0) / 4, y: band[0].y, columns, rows: band });
        band = [];
      }
      band.push(row);
    }
    if (band.length)
      panels.push({ x: columns.reduce((a, b) => a + b, 0) / 4, y: band[0].y, columns, rows: band });
  }
  return panels;
}

// Read printed row numbers when the PDF text layer exposes them. Some PDFs
// encode these digits incorrectly, so the established geometric row-order
// fallback remains active whenever a printed number cannot be read.
function attachPrintedNumbers(page, viewport, panels, radius) {
  return page.getTextContent().then((content) => {
    const labels = [];
    for (const item of content.items || []) {
      if (typeof item.str !== "string") continue;
      const match = item.str.trim().match(/^(?:\(\s*)?(\d{1,4})(?:\s*\))?[.):]?$/);
      if (!match) continue;
      const point = viewport.convertToViewportPoint(item.transform?.[4] || 0, item.transform?.[5] || 0);
      labels.push({ number: Number(match[1]), x: point[0], y: point[1] });
    }
    const used = new Set();
    for (const panel of panels)
      for (const row of panel.rows) {
        const firstCircleX = panel.columns[0];
        const candidates = labels.filter(
          (label) =>
            !used.has(label) &&
            label.x < firstCircleX &&
            firstCircleX - label.x <= radius * 6 &&
            Math.abs(label.y - row.y) <= radius * 1.25,
        );
        candidates.sort((a, b) => Math.abs(a.y - row.y) - Math.abs(b.y - row.y));
        if (
          candidates.length &&
          (candidates.length === 1 ||
            Math.abs(candidates[0].y - row.y) + radius * 0.08 < Math.abs(candidates[1].y - row.y))
        ) {
          row.printedNumber = candidates[0].number;
          used.add(candidates[0]);
        }
      }
  });
}

// Fallback that samples the interior of each detected bubble directly.
// Some PDFs split/anti-alias the blue fill into small components, so the
// connected-component threshold can miss a selected answer. The center disk
// avoids the printed lowercase letter and the outline.
function bubbleBlueRatio(imageData, width, height, circle, radius) {
  const data = imageData.data;
  const sampleRadius = Math.max(3, Math.round(radius * 0.42));
  let total = 0,
    blue = 0;
  for (let dy = -sampleRadius; dy <= sampleRadius; dy++) {
    for (let dx = -sampleRadius; dx <= sampleRadius; dx++) {
      if (dx * dx + dy * dy > sampleRadius * sampleRadius) continue;
      const x = Math.round(circle.x + dx),
        y = Math.round(circle.y + dy);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const i = (y * width + x) * 4;
      total++;
      if (isBlue(data[i], data[i + 1], data[i + 2])) blue++;
    }
  }
  return total ? blue / total : 0;
}

function matchBlueMarks(panels, marks, radius, imageData, width, height) {
  const answers = {};
  const ordered = [...panels].sort((a, b) => {
    if (Math.abs(a.y - b.y) <= radius * 2.2) return a.x - b.x;
    return a.y - b.y;
  });
  let questionNumber = 1,
    unclearCount = 0,
    matchedCount = 0;
  for (const panel of ordered) {
    for (const row of panel.rows) {
      const rowNumber =
        Number.isInteger(row.printedNumber) && row.printedNumber > 0 ? row.printedNumber : questionNumber;
      const blueRatios = row.circles.map((circle) =>
        bubbleBlueRatio(imageData, width, height, circle, radius),
      );
      const filled = blueRatios
        .map((ratio, column) => ({ ratio, column }))
        .filter((item) => item.ratio >= 0.2);
      const near = marks
        .map((mark) => {
          let nearest = { distance: Infinity, column: -1 };
          row.circles.forEach((circle, index) => {
            const distance = Math.hypot(mark.x - circle.x, mark.y - circle.y);
            if (distance < nearest.distance) nearest = { distance, column: index };
          });
          return { ...nearest, mark };
        })
        .filter((x) => x.distance <= radius * 0.72);
      // Direct fill sampling takes priority when exactly one bubble is clearly
      // blue. The original component detector remains a fallback for other PDFs.
      const selectedColumn =
        filled.length === 1
          ? filled[0].column
          : filled.length === 0 && near.length === 1
            ? near[0].column
            : -1;
      if (selectedColumn >= 0 && !Object.prototype.hasOwnProperty.call(answers, String(rowNumber))) {
        answers[String(rowNumber)] = "ABCD"[selectedColumn];
        matchedCount++;
      } else unclearCount++;
      questionNumber++;
    }
  }
  return { answers, count: questionNumber - 1, matchedCount, unclearCount, panelCount: ordered.length };
}

// First read only the PDF text layer to locate answer-key pages. This does
// not rasterize pages and avoids rendering the entire book as images.
function answerPageScore(text) {
  const t = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return 0;
  let score = 0;
  if (/\b(answer\s*key|answers?|correct\s*answers?|solutions?)\b/i.test(t)) score += 6;
  const numberedPairs = (t.match(/(?:^|\s|\|)\d{1,3}\s*[).:\-]?\s*[A-D](?=\s|$|\|)/gi) || []).length;
  if (numberedPairs >= 4) score += 5;
  const hasFourLetters = /\bA\b/.test(t) && /\bB\b/.test(t) && /\bC\b/.test(t) && /\bD\b/.test(t);
  const numbers = (t.match(/(?:^|\s)\d{1,3}(?=\s|[).:\-|]|$)/g) || []).length;
  if (hasFourLetters && numbers >= 4) score += 4;
  const questionMarkers = (t.match(/(?:^|\s)\d{1,3}[.)]\s+[A-Za-z]{8,}/g) || []).length;
  if (questionMarkers >= 3 && score < 6) score -= 3;
  return score;
}

export async function detect(file) {
  const lib = await loadPdfJs();
  const pdf = await lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;
  const pageTexts = [],
    pageScores = [];
  // Text-only preflight across pages. No canvas/images are created here.
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const text = (content.items || [])
      .map((item) => (typeof item.str === "string" ? item.str : ""))
      .join(" ");
    pageTexts.push(text);
    pageScores.push(answerPageScore(text));
  }
  let selected = pageScores.map((score, index) => ({ page: index + 1, score })).filter((x) => x.score >= 4);
  // Include short continuation pages immediately after an explicit answer-key heading.
  for (let i = 0; i < pageScores.length; i++) {
    if (/\b(answer\s*key|answers?|correct\s*answers?|solutions?)\b/i.test(pageTexts[i])) {
      for (let j = i + 1; j < Math.min(pageScores.length, i + 4); j++) {
        if (pageScores[j] >= 2) selected.push({ page: j + 1, score: pageScores[j] });
        else break;
      }
    }
  }
  selected = [...new Map(selected.map((x) => [x.page, x])).values()].sort((a, b) => a.page - b.page);
  if (!selected.length) {
    return {
      answers: {},
      message:
        "لم أستطع تحديد صفحات مفتاح الإجابة من النص؛ لم أحوّل صفحات الملف إلى صور. ستظل الأسئلة قابلة للاستيراد وتُترك الإجابات للمراجعة اليدوية.",
    };
  }

  const allAnswers = {},
    detectedPages = [],
    warnings = [];
  let totalRows = 0,
    matchedCount = 0,
    unclearCount = 0,
    panelCount = 0;
  for (const selectedPage of selected) {
    const page = await pdf.getPage(selectedPage.page),
      viewport = page.getViewport({ scale: 1.8 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport }).promise;
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const marks = blueComponents(imageData, canvas.width, canvas.height);
    if (marks.length >= 3) {
      const detected = detectCircleCenters(imageData, canvas.width, canvas.height, marks);
      const panels = detectPanels(detected.centers, detected.radius);
      if (panels.length) {
        await attachPrintedNumbers(page, viewport, panels, detected.radius);
        // OCR printed numbers missed by the PDF text layer, on this selected page only.
        try {
          await attachOcrNumbers(canvas, panels, detected.radius);
        } catch (ocrError) {
          console.warn("MedQ answer-key OCR number detection failed:", ocrError);
        }
        const matched = matchBlueMarks(
          panels,
          marks,
          detected.radius,
          imageData,
          canvas.width,
          canvas.height,
        );
        totalRows += matched.count;
        matchedCount += matched.matchedCount;
        unclearCount += matched.unclearCount;
        panelCount += matched.panelCount;
        // Printed question numbers take priority. Geometry order is a fallback
        // only for rows where the text layer did not expose the number.
        for (const [number, letter] of Object.entries(matched.answers)) {
          if (!Object.prototype.hasOwnProperty.call(allAnswers, number)) allAnswers[number] = letter;
          else warnings.push(`تكرر رقم السؤال ${number} في أكثر من جدول؛ احتفظنا بأول قراءة.`);
        }
        detectedPages.push(selectedPage.page);
      }
    }
    // Release the large pixel buffer/canvas promptly before the next page.
    canvas.width = canvas.height = 1;
  }
  if (!matchedCount)
    return {
      answers: {},
      message: "تم تحديد صفحات مفتاح الإجابة لكن لم تُقرأ الدوائر بثقة؛ ستُترك الإجابات للمراجعة اليدوية.",
    };
  const warning = unclearCount ? `، و${unclearCount} إجابة غير واضحة تُركت للمراجعة` : "";
  const duplicateWarning = warnings.length ? " توجد أرقام مكررة تحتاج مراجعة." : "";
  return {
    answers: allAnswers,
    message: `تم تحليل صفحات مفتاح الإجابة فقط (${detectedPages.join("، ")})، والتعرف على ${matchedCount} من ${totalRows} إجابة في ${panelCount} جدول${warning}.${duplicateWarning}`,
  };
}
